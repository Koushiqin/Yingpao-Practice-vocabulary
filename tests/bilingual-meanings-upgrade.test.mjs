import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

test("旧库升级保留词书归属、学习排期、待答题与历史作答", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "vocab-01-legacy-"));
  const database = join(dir, "legacy.db");
  process.env.DATABASE_URL = "file:" + database.replaceAll("\\", "/");
  const schema = join(dir, "schema.prisma");
  const tool = "node_modules/prisma/build/index.js";
  let client;
  t.after(async () => {
    await client?.$disconnect();
    rmSync(dir, { recursive: true, maxRetries: 5, retryDelay: 100 });
  });
  copyFileSync("prisma/schema.prisma", schema);
  mkdirSync(join(dir, "migrations"));
  copyFileSync("prisma/migrations/migration_lock.toml", join(dir, "migrations/migration_lock.toml"));
  for (const name of readdirSync("prisma/migrations").filter(name => /^\d/.test(name) && name < "20261209060000_study_answer_snapshots")) {
    cpSync(join("prisma/migrations", name), join(dir, "migrations", name), { recursive: true });
  }
  new DatabaseSync(database).close();
  execFileSync(process.execPath, [tool, "migrate", "deploy", "--schema", schema]);
  const db = new DatabaseSync(database);
  db.exec(`
    INSERT INTO "User" (id, displayName) VALUES ('demo', 'Legacy');
    INSERT INTO "Book" (id, title, kind, ownerId) VALUES ('sat', 'SAT', 'SYSTEM', NULL), ('old', 'Old', 'CUSTOM', 'demo');
    INSERT INTO "Word" (id, spelling, meaning) VALUES ('system-predict', 'predict', '预测'), ('custom-predict', 'predict', '旧词原文');
    INSERT INTO "BookWord" VALUES ('sat', 'system-predict'), ('old', 'custom-predict');
    INSERT INTO "WordProgress" (userId, wordId, firstLearnedAt, dueOn, stage) VALUES ('demo', 'custom-predict', 1796778000000, '2020-01-02', 2);
    INSERT INTO "StudySession" (id, userId, kind, active) VALUES ('old-group', 'demo', 'REVIEW', 1);
    INSERT INTO "StudyItem" (id, sessionId, wordId, position) VALUES ('old-item', 'old-group', 'custom-predict', 0);
    INSERT INTO "StudyQuestion" (id, itemId, submissionId, options, meaning, meaningVersion) VALUES ('old-question', 'old-item', 'old-submission', '[]', '旧词原文', 1);
    INSERT INTO "StudyQuestion" (id, itemId, submissionId, options, meaning, meaningVersion, revealedAt) VALUES ('answered', 'old-item', 'old-answer', '[]', '历史释义', 1, 1796778000000);
    INSERT INTO "StudySubmission" (userId, id, questionId, answer, answeredAt, correct, dueOn, todayLearned, completed, finished)
    VALUES ('demo', 'old-answer', 'answered', 'self-assess:fail', 1796778000000, false, '2020-01-02', 0, 0, false);
  `);
  function snapshot(database) {
    return {
      membership: database.prepare('SELECT * FROM "BookWord" ORDER BY bookId, wordId').all(),
      progress: database.prepare('SELECT * FROM "WordProgress"').all(),
      history: database.prepare(`
        SELECT userId, id, questionId, answer, answeredAt, correct, firstLearnedAt, dueOn, todayLearned, completed, finished
        FROM "StudySubmission"
      `).all(),
      questions: database.prepare('SELECT id, itemId, submissionId, options, meaning, meaningVersion, revealedAt FROM "StudyQuestion" ORDER BY id').all(),
    };
  }
  const before = snapshot(db);
  db.close();
  execFileSync(process.execPath, ["scripts/migrate.mjs"]);
  const upgraded = new DatabaseSync(database);
  try {
    assert.deepEqual(snapshot(upgraded), before);
    assert.equal(upgraded.prepare('SELECT roundPosition FROM "StudySubmission" WHERE id = ?').get("old-answer").roundPosition, null);
    assert.equal(upgraded.prepare('SELECT meaningZh FROM "Word" WHERE id = ?').get("system-predict").meaningZh, "预测");
    assert.deepEqual({ ...upgraded.prepare('SELECT id, meaning, meaningZh, meaningEn FROM "Word" WHERE id = ?').get("custom-predict") },
      { id: "custom-predict", meaning: "旧词原文", meaningZh: null, meaningEn: null });
  } finally {
    upgraded.close();
  }
  ({ db: client } = await import("../lib/db.ts"));
  const books = await import("../app/api/books/route.ts");
  const words = await import("../app/api/words/route.ts");
  const learn = await import("../app/api/learn/route.ts");
  const learned = await import("../app/api/learned/route.ts");
  const review = await import("../app/api/review/route.ts");
  async function call(handler, body, path = "/") {
    const response = await handler(new Request("http://localhost" + path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : undefined));
    assert.equal(response.status, 200);
    return response.json();
  }
  assert.equal((await call(words.GET, undefined, "/?q=predict")).items[0].id, "system-predict");
  assert.equal((await call(books.GET, undefined, "/?id=old")).members[0].word.meaning, "旧词原文");
  assert.equal((await call(learned.GET)).items[0].wordId, "custom-predict");
  assert.equal((await call(review.POST, { action: "start" })).card.questionId, "old-question");
  assert.deepEqual(await call(review.POST, { action: "reveal", questionId: "old-question", submissionId: "old-submission" }), { meaning: "旧词原文" });
  const entry = { action: "self-assess", questionId: "old-question", submissionId: "old-submission", passed: true };
  const answer = await call(review.POST, entry);
  assert.equal(answer.meaning, "旧词原文");
  assert.ok(answer.dueOn > "2020-01-02");
  assert.deepEqual(await call(review.POST, entry), answer);
  await call(books.POST, { action: "set-enabled", bookId: "sat", enabled: true });
  const { card } = await call(learn.POST, { action: "start" });
  const reveal = await call(learn.POST, { action: "reveal", questionId: card.questionId, submissionId: card.submissionId });
  assert.equal(reveal.meaning, "预测");
  console.log("Legacy Prisma upgrade: system ID and Chinese explanation, old word and progress, pending question snapshot passed.");
});

test("新库初始化内置中文释义，重新初始化只补空值", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "vocab-01-fresh-"));
  t.after(() => rmSync(dir, { recursive: true, maxRetries: 5, retryDelay: 100 }));
  const database = join(dir, "fresh.db");
  const env = { ...process.env, DATABASE_URL: "file:" + database.replaceAll("\\", "/") };
  const seed = () => execFileSync(process.execPath, ["--import", "tsx", "prisma/seed.ts"], { env });
  execFileSync(process.execPath, ["scripts/migrate.mjs"], { env });
  seed();
  const db = new DatabaseSync(database);
  try {
    const word = db.prepare('SELECT id, meaning, meaningZh FROM "Word" WHERE id = ?');
    assert.deepEqual({ ...word.get("system-predict") }, { id: "system-predict", meaning: "预测", meaningZh: "预测" });
    db.exec(`
      UPDATE "Word" SET "meaningZh" = '' WHERE id = 'system-predict';
      UPDATE "Word" SET "meaningZh" = '已有中文' WHERE id = 'system-sustain';
      INSERT INTO "StudySession" (id, userId, kind, active) VALUES ('saved-session', 'demo', 'REVIEW', true);
      INSERT INTO "StudyItem" (id, sessionId, wordId, position) VALUES ('saved-item', 'saved-session', 'system-predict', 0);
      INSERT INTO "StudyQuestion" (id, itemId, submissionId, options, meaning, meaningVersion, explanation)
      VALUES ('saved-question', 'saved-item', 'saved-answer', '[]', '原释义', 1, '{"meaningZh":"原释义","examples":[]}');
    `);
    const progress = db.prepare('SELECT * FROM "WordProgress" ORDER BY wordId');
    const questions = db.prepare('SELECT * FROM "StudyQuestion"');
    const expectedProgress = progress.all();
    const expectedQuestions = questions.all();
    seed();
    assert.equal(word.get("system-predict").meaningZh, "预测");
    assert.equal(word.get("system-sustain").meaningZh, "已有中文");
    assert.deepEqual(progress.all(), expectedProgress);
    assert.deepEqual(questions.all(), expectedQuestions);
  } finally {
    db.close();
  }
});
