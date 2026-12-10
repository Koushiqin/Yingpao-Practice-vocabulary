import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { PrismaClient } from "@prisma/client";

const tables = [
  "User", "Book", "BookUnit", "BookWord", "UnitWord", "EnabledBook", "Word", "WordAnnotation",
  "WordProgress", "StudySettings", "StudySession", "StudyItem", "StudyQuestion", "StudySubmission",
  "XlsxImportPreview", "ImportConfirmation",
];
const now = new Date("2026-12-09T16:30:00Z");
process.env.VOCAB_LEARNING_TIME_ZONE = "Asia/Shanghai";
const book = (id, ownerId) => ({ id, ownerId, title: id, kind: "CUSTOM" });
const submission = (userId, questionId) => ({
  userId, questionId, id: questionId, answer: "答案", answeredAt: now, correct: true,
  todayLearned: 1, completed: 1, finished: true,
});

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), "vocab-demo-reset-"));
  const url = "file:" + join(dir, "demo.db").replaceAll("\\", "/");
  const env = { ...process.env, DATABASE_URL: url, VOCAB_LEARNING_TIME_ZONE: "Asia/Shanghai" };
  const db = new PrismaClient({ datasourceUrl: url });
  t.after(async () => { await db.$disconnect(); await rm(dir, { recursive: true, force: true }); });
  const run = (...args) => spawnSync(process.execPath, args, { env, encoding: "utf8" });
  const ok = (result) => assert.equal(result.status, 0, result.stderr || result.error?.message);
  const seed = () => ok(run("--import", "tsx", "prisma/seed.ts"));
  ok(run("scripts/migrate.mjs"));
  seed();
  await db.user.createMany({ data: [{ id: "other", displayName: "其他" }, { id: "third", displayName: "第三" }] });
  await db.book.createMany({ data: [book("demo-extra", "demo"), book("other-extra", "other")] });
  await db.word.create({ data: { id: "unowned", spelling: "sample", meaning: "样例" } });
  await db.bookWord.create({ data: { bookId: "demo-extra", wordId: "unowned" } });
  await db.bookUnit.create({ data: { bookId: "demo-extra", id: "a", name: "A", position: 0 } });
  await db.unitWord.create({ data: { bookId: "demo-extra", unitId: "a", wordId: "unowned", position: 0 } });
  await db.enabledBook.createMany({ data: [{ userId: "demo", bookId: "demo-extra" }, { userId: "other", bookId: "sat" }] });
  await db.studySettings.createMany({ data: [
    { userId: "demo", dailyGoal: 3, learnCapacity: 2, reviewCapacity: 4 }, { userId: "other", dailyGoal: 9 },
  ] });
  await db.wordProgress.createMany({ data: [
    { userId: "demo", wordId: "unowned", firstLearnedAt: now }, { userId: "other", wordId: "system-evidence", firstLearnedAt: now },
  ] });
  for (const kind of ["LEARN", "REVIEW"]) {
    for (const active of [true, null]) {
      const id = kind + (active ? "-open" : "-done");
      await db.studySession.create({
        data: { id, kind, active, userId: "demo", items: { create: {
          wordId: "unowned", position: 0, completed: !active,
          questions: { create: { id, options: [], meaning: "答案", meaningVersion: 1 } },
        } } },
      });
      if (!active) await db.studySubmission.create({ data: submission("demo", id) });
    }
  }
  await db.studySession.create({ data: { userId: "other", kind: "LEARN" } });
  for (const userId of ["demo", "other"]) {
    await db.xlsxImportPreview.create({ data: { userId, id: "preview", title: "草稿", units: [] } });
    await db.importConfirmation.create({ data: { userId, id: "legacy", fingerprint: "fixture" } });
  }
  const snapshot = async () => Object.fromEntries(await Promise.all(tables.map(async (table) => [
    table, (await db.$queryRawUnsafe(`SELECT * FROM "${table}"`)).map(row => JSON.stringify(row, (_, value) =>
      typeof value === "bigint" ? value.toString() : value)).sort(),
  ])));
  return { db, seed, snapshot, ok, reset: (...args) => run("--import", "tsx", "scripts/reset-demo.ts", ...args) };
}

test("显式重置可重复恢复默认值，保留其他账号和共享数据", async (t) => {
  const { db, reset, snapshot, ok } = await fixture(t);
  const before = await snapshot();
  for (let iteration = 0; iteration < 2; iteration++) {
    const beforeDay = Date.now();
    ok(reset("--confirm"));
    const afterDay = Date.now();
    const after = await snapshot();
    for (const table of ["User", "Word", "WordAnnotation"]) assert.deepEqual(after[table], before[table]);
    for (const table of tables) {
      const otherRows = rows => rows.filter(row => {
        const data = JSON.parse(row);
        return data.userId === "other" || data.ownerId === "other" || ["sat", "ielts", "toefl"].includes(data.bookId)
          && (table === "BookWord" || data.userId === "other") || table === "Book" && data.kind === "SYSTEM";
      });
      assert.deepEqual(otherRows(after[table]), otherRows(before[table]), table);
    }
    for (const table of ["BookUnit", "UnitWord", "StudyItem", "StudyQuestion", "StudySubmission"]) assert.deepEqual(after[table], []);
    for (const model of [db.studySettings, db.studySession, db.xlsxImportPreview, db.importConfirmation]) {
      assert.equal(await model.count({ where: { userId: "demo" } }), 0);
    }
    assert.deepEqual(await db.book.findMany({ where: { ownerId: "demo" }, select: { id: true } }), [{ id: "demo-custom" }]);
    assert.deepEqual(await db.bookWord.findMany({ where: { bookId: "demo-custom" }, select: { wordId: true } }), [{ wordId: "system-predict" }]);
    assert.deepEqual(await db.enabledBook.findMany({ where: { userId: "demo" }, select: { bookId: true } }), [{ bookId: "sat" }]);
    const dates = (await db.wordProgress.findMany({ where: { userId: "demo" }, orderBy: { wordId: "asc" } }))
      .map(({ wordId, dueOn }) => [wordId, dueOn]);
    assert.ok([beforeDay, afterDay].some(time => JSON.stringify(dates) ===
      JSON.stringify([["system-contrast", day(time, -1)], ["system-evidence", day(time, 0)]])));
  }
});

function day(time, offset) {
  const shanghai = new Date(time + (8 + offset * 24) * 3_600_000);
  return shanghai.toISOString().slice(0, 10);
}

test("固定上海午夜后时点生成当天和前一天的到期日", async (t) => {
  const { db } = await fixture(t);
  const { restoreDemoDefaults } = await import("../prisma/demo-defaults.ts");
  await db.$transaction(async tx => {
    await tx.user.delete({ where: { id: "demo" } });
    await restoreDemoDefaults(tx, now);
  });
  const dates = Object.fromEntries((await db.wordProgress.findMany({ where: { userId: "demo" } }))
    .map(({ wordId, dueOn }) => [wordId, dueOn]));
  assert.deepEqual(dates, { "system-evidence": "2026-12-10", "system-contrast": "2026-12-09" });
});

test("演示重置级联清理分轮成员并保留其他账号正在学习的分轮", async (t) => {
  const { db, reset, ok } = await fixture(t);
  await db.studySession.update({
    where: { id: "LEARN-open" },
    data: { roundState: { create: {} } },
  });
  const demoItem = await db.studyItem.findFirstOrThrow({ where: { sessionId: "LEARN-open" } });
  await db.learnRoundMember.create({
    data: { sessionId: "LEARN-open", round: 1, itemId: demoItem.id, position: 0, questionId: "LEARN-open" },
  });
  const other = await db.studySession.findFirstOrThrow({ where: { userId: "other" } });
  const otherItem = await db.studyItem.create({
    data: { sessionId: other.id, wordId: "system-predict", position: 0 },
  });
  const data = { sessionId: other.id, round: 1, itemId: otherItem.id, position: 0, visited: true };
  const otherRound = await db.learnRound.create({ data: { sessionId: other.id, cursorItemId: otherItem.id } });
  const otherMember = await db.learnRoundMember.create({ data });
  ok(reset("--confirm"));
  assert.deepEqual(await db.learnRound.findMany(), [otherRound]);
  assert.deepEqual(await db.learnRoundMember.findMany(), [otherMember]);
});

test("确认、样例缺失与事务回滚", async (t) => {
  const { db, reset, seed, snapshot } = await fixture(t);
  const original = await snapshot();
  const rejectReset = async (message, ...args) => {
    const before = await snapshot();
    const result = reset(...args);
    assert.equal(result.status, 1);
    assert.match(result.stderr, message);
    assert.deepEqual(await snapshot(), before);
  };
  await rejectReset(/--confirm/);
  await db.bookWord.delete({ where: { bookId_wordId: { bookId: "sat", wordId: "system-evidence" } } });
  await rejectReset(/npm run db:seed/, "--confirm");
  seed();
  assert.deepEqual(await snapshot(), original);
  await db.$executeRawUnsafe(`CREATE TRIGGER reject_demo_restore BEFORE INSERT ON Book
    WHEN NEW.id = 'demo-custom' BEGIN SELECT RAISE(ABORT, 'fixture blocks restore'); END`);
  await rejectReset(/fixture blocks restore|constraint/, "--confirm");
});

test("重置拒绝级联删除其他账号的词书启用关系", async (t) => {
  const { db, reset, snapshot } = await fixture(t);
  await db.enabledBook.create({ data: { userId: "other", bookId: "demo-extra" } });
  const before = await snapshot();
  const result = reset("--confirm");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /启用记录/);
  assert.deepEqual(await snapshot(), before);
});

test("重置拒绝级联删除任意其他账号对演示题目的作答", async (t) => {
  const { db, reset, snapshot } = await fixture(t);
  await db.studySubmission.create({ data: submission("third", "LEARN-open") });
  const before = await snapshot();
  const result = reset("--confirm");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /作答记录/);
  assert.deepEqual(await snapshot(), before);
});
