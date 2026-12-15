import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

test("部署教师任务迁移后旧学习组、复习题、作答快照及设置仍可使用", async t => {
  const workspace = await mkdtemp(join(tmpdir(), "teacher-task-upgrade-"));
  const database = join(workspace, "upgrade.db");
  process.env.DATABASE_URL = "file:" + database.replaceAll("\\", "/");
  process.env.VOCAB_IDENTITY_MODE = "demo";
  let db;
  t.after(async () => {
    await db?.$disconnect();
    await rm(workspace, { recursive: true, force: true });
  });
  const schema = join(workspace, "schema.prisma");
  const target = join(workspace, "migrations");
  await cp("prisma/schema.prisma", schema);
  await mkdir(target);
  for (const name of await readdir("prisma/migrations")) {
    if (name === "migration_lock.toml" || name < "20261215090000_host_student_identity") {
      await cp(join("prisma/migrations", name), join(target, name), { recursive: true });
    }
  }
  const original = new DatabaseSync(database);
  try {
    execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy", "--schema", schema]);
    original.exec(`
      INSERT INTO "User" ("id", "displayName") VALUES ('demo', '旧学生');
      INSERT INTO "StudySettings" ("userId", "learnCapacity", "reviewCapacity", "dailyGoal") VALUES ('demo', 7, 11, 4);
      INSERT INTO "Word" ("id", "spelling", "meaning") VALUES
        ('prior-learn', 'legacy-new', '旧学习释义'), ('prior-review', 'legacy-due', '旧复习释义');
      INSERT INTO "WordProgress" ("userId", "wordId", "firstLearnedAt", "dueOn", "stage")
        VALUES ('demo', 'prior-review', 1700000000000, '2020-01-01', 2);
      INSERT INTO "StudySession" ("id", "userId", "kind", "active") VALUES
        ('existing-learn', 'demo', 'LEARN', 1), ('existing-review', 'demo', 'REVIEW', 1);
      INSERT INTO "StudyItem" ("id", "sessionId", "wordId", "position") VALUES
        ('prior-learn-item', 'existing-learn', 'prior-learn', 0),
        ('prior-review-item', 'existing-review', 'prior-review', 0);
      INSERT INTO "StudyQuestion" ("id", "itemId", "submissionId", "options", "meaning", "meaningVersion") VALUES
        ('prior-learn-q', 'prior-learn-item', 'prior-learn-submit', '["干扰","旧学习释义"]', '旧学习释义', 1),
        ('prior-review-q', 'prior-review-item', 'prior-review-submit', '["干扰","旧复习释义"]', '旧复习释义', 1),
        ('prior-review-wrong', 'prior-review-item', 'prior-review-wrong-submit', '["干扰","旧复习释义"]', '旧复习释义', 1);
      INSERT INTO "StudySubmission"
        ("userId", "id", "questionId", "answer", "answeredAt", "correct", "todayLearned", "completed", "finished")
        VALUES ('demo', 'prior-review-wrong-submit', 'prior-review-wrong', '干扰', 1700000010000, 0, 0, 0, 0);
    `);
  } finally {
    original.close();
  }

  execFileSync(process.execPath, ["scripts/migrate.mjs"]);
  ({ db } = await import("../lib/db.ts"));
  const { POST: rounds } = await import("../app/api/learn/rounds/route.ts");
  const { POST: legacy } = await import("../app/api/learn/route.ts");
  const { POST: review } = await import("../app/api/review/route.ts");
  const { GET: settings } = await import("../app/api/sessions/route.ts");
  const { default: Home } = await import("../app/page.tsx");
  const { renderToStaticMarkup } = await import("react-dom/server");

  const post = async (route, body) => {
    const response = await route(new Request("http://localhost", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    }));
    assert.equal(response.status, 200, await response.clone().text());
    return response.json();
  };
  assert.deepEqual(await (await settings()).json(), { learnCapacity: 7, reviewCapacity: 11 });
  assert.match(renderToStaticMarkup(await Home()), /每日新词目标 <strong>0 \/ 4/);
  assert.deepEqual(await post(rounds, { action: "resume" }), { phase: "legacy", sessionId: "existing-learn" });
  const { card: newCard } = await post(legacy, { action: "resume-legacy", sessionId: "existing-learn" });
  assert.equal(newCard.questionId, "prior-learn-q");
  assert.deepEqual(newCard.options, ["干扰", "旧学习释义"]);
  const { card: dueCard } = await post(review, { action: "start" });
  assert.equal(dueCard.questionId, "prior-review-q");
  const replay = await post(review, {
    action: "answer", questionId: "prior-review-wrong", submissionId: "prior-review-wrong-submit", answer: "干扰",
  });
  assert.equal(replay.correct, false);
  assert.equal(replay.meaning, "旧复习释义");
  assert.equal((await post(review, { action: "start" })).card.questionId, dueCard.questionId);
  const learned = await post(legacy, {
    action: "answer", questionId: newCard.questionId, submissionId: newCard.submissionId, answer: "旧学习释义",
  });
  assert.equal(learned.correct, true);
  assert.match(renderToStaticMarkup(await Home()), /每日新词目标 <strong>1 \/ 4/);
  assert.equal((await post(review, {
    action: "answer", questionId: dueCard.questionId, submissionId: dueCard.submissionId, answer: "旧复习释义",
  })).firstLearnedAt, "2023-11-14T22:13:20.000Z");
});
