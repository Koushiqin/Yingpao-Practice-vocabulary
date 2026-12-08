import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const start = { action: "start" };
const answer = (card, value = card.meaning) => ({
  action: "answer", questionId: card.questionId, submissionId: card.submissionId, answer: value,
});

async function post(route, body, status = 200) {
  const response = await route(new Request("http://localhost", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }));
  const data = await response.json();
  assert.equal(response.status, status, JSON.stringify(data));
  return data;
}

test("学习组续做、结束与容量设置", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "vocab-sessions-"));
  const file = join(dir, "sessions.db");
  process.env.DATABASE_URL = "file:" + file.replaceAll("\\", "/");
  process.env.VOCAB_LEARNING_TIME_ZONE = "Asia/Shanghai";
  let db;
  t.after(async () => {
    await db?.$disconnect();
    await rm(file, { force: true });
    await rmdir(dir);
  });
  execFileSync(process.execPath, ["scripts/migrate.mjs"]);
  execFileSync(process.execPath, ["--import", "tsx", "prisma/seed.ts"]);
  ({ db } = await import("../lib/db.ts"));
  const { POST: learn } = await import("../app/api/learn/route.ts");
  const { POST: review } = await import("../app/api/review/route.ts");

  await t.test("新词组和复习组在两个标签页及上海午夜后续做同一题", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: new Date("2100-01-01T15:59:00Z") });
    const [firstLearn, otherLearn, firstReview, otherReview] = await Promise.all([
      post(learn, start), post(learn, start), post(review, start), post(review, start),
    ]);
    assert.deepEqual(firstLearn, otherLearn);
    assert.deepEqual(firstReview, otherReview);
    assert.notEqual(firstLearn.sessionId, firstReview.sessionId);
    assert.equal(firstLearn.total, 2);
    assert.equal(firstReview.total, 2);

    t.mock.timers.setTime(Date.parse("2100-01-01T16:01:00Z"));
    assert.deepEqual(await post(learn, start), firstLearn);
    assert.deepEqual(await post(review, start), firstReview);
  });

  await t.test("主动结束保留已保存结果，未完成词回队列，拒绝旧题和跨组操作", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: new Date("2100-01-02T03:00:00Z") });
    const { POST: sessions } = await import("../app/api/sessions/route.ts");
    const finish = (kind, sessionId) => post(sessions, { action: "end", kind, sessionId });
    const originalLearn = await post(learn, start);
    const originalReview = await post(review, start);
    const learned = answer(originalLearn.card);
    const reviewed = answer(originalReview.card);
    const savedLearn = await post(learn, learned);
    const savedReview = await post(review, reviewed);
    const remainingLearn = await post(learn, start);
    const remainingReview = await post(review, start);
    const incorrect = remainingReview.card.options.find((option) => option !== remainingReview.card.meaning);
    const missed = await post(review, answer(remainingReview.card, incorrect));
    assert.equal(missed.correct, false);
    const oldRetry = await post(review, start);

    await post(sessions, { action: "end", kind: "REVIEW", sessionId: originalLearn.sessionId }, 404);
    await finish("LEARN", originalLearn.sessionId);
    assert.deepEqual(await post(review, start), oldRetry);
    await finish("REVIEW", originalReview.sessionId);
    await post(learn, answer(remainingLearn.card), 409);
    await post(review, answer(oldRetry.card), 409);
    assert.deepEqual(await post(learn, learned), savedLearn);
    assert.deepEqual(await post(review, reviewed), savedReview);

    const nextLearn = await post(learn, start);
    const nextReview = await post(review, start);
    assert.notEqual(nextLearn.sessionId, originalLearn.sessionId);
    assert.notEqual(nextReview.sessionId, originalReview.sessionId);
    assert.equal(nextLearn.total, 1);
    assert.equal(nextReview.total, 1);
    assert.equal(nextLearn.card.wordId, remainingLearn.card.wordId);
    assert.equal(nextReview.card.wordId, remainingReview.card.wordId);
    assert.notEqual(nextReview.card.submissionId, oldRetry.card.submissionId);
    await finish("REVIEW", originalReview.sessionId);
    assert.deepEqual(await post(review, start), nextReview);
    assert.equal((await post(review, answer(nextReview.card))).dueOn, "2100-01-03");
    assert.equal((await post(learn, answer(nextLearn.card))).finished, true);
  });

  await t.test("容量默认 20/30，校验 1–100，只从对应类型的下一组生效", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: new Date("2100-01-02T03:10:00Z") });
    const { GET, POST: sessions } = await import("../app/api/sessions/route.ts");
    const settings = async () => {
      const response = await GET();
      assert.equal(response.status, 200);
      return response.json();
    };
    const save = (kind, capacity, status = 200) => post(sessions, { action: "capacity", kind, capacity }, status);
    const finish = (kind, sessionId) => post(sessions, { action: "end", kind, sessionId });
    assert.deepEqual(await settings(), { learnCapacity: 20, reviewCapacity: 30 });
    for (const value of [0, 101, 1.5, "4", null]) {
      const invalid = await save("LEARN", value, 400);
      assert.match(invalid.message, /1.*100/);
    }
    assert.deepEqual(await settings(), { learnCapacity: 20, reviewCapacity: 30 });

    const ids = Array.from({ length: 104 }, (_, index) => String(index).padStart(3, "0"));
    await db.word.createMany({
      data: ids.flatMap((id) => [
        { id: "learn-" + id, spelling: "learn-" + id, meaning: "新词 " + id },
        { id: "review-" + id, spelling: "review-" + id, meaning: "复习 " + id },
      ]),
    });
    await db.bookWord.createMany({ data: ids.map((id) => ({ bookId: "sat", wordId: "learn-" + id })) });
    await db.wordProgress.createMany({
      data: ids.map((id) => ({
        userId: "demo", wordId: "review-" + id, dueOn: "2100-01-02", firstLearnedAt: new Date("2100-01-01T03:00:00Z"),
      })),
    });
    const originalLearn = await post(learn, start);
    const originalReview = await post(review, start);
    assert.equal(originalLearn.total, 20);
    assert.equal(originalReview.total, 30);
    await Promise.all([save("LEARN", 1), save("REVIEW", 100)]);
    assert.deepEqual(await settings(), { learnCapacity: 1, reviewCapacity: 100 });
    await save("REVIEW", 101, 400);
    assert.deepEqual(await settings(), { learnCapacity: 1, reviewCapacity: 100 });
    assert.deepEqual(await post(learn, start), originalLearn);
    assert.deepEqual(await post(review, start), originalReview);
    await finish("LEARN", originalLearn.sessionId);
    await finish("REVIEW", originalReview.sessionId);

    const nextLearn = await post(learn, start);
    const nextReview = await post(review, start);
    assert.equal(nextLearn.total, 1);
    assert.equal(nextReview.total, 100);
    assert.equal((await post(learn, answer(nextLearn.card))).finished, true);
    await save("LEARN", 100);
    assert.equal((await post(learn, start)).total, 100);
    assert.deepEqual(await post(review, start), { ...nextReview, todayLearned: nextReview.todayLearned + 1 });
  });

  await t.test("停用词书后仍能续做原组，结束后按当前启用来源重新抽词", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: new Date("2100-01-02T03:15:00Z") });
    const { POST: sessions } = await import("../app/api/sessions/route.ts");
    const learningGroup = await post(learn, start);
    const reviewGroup = await post(review, start);
    await db.enabledBook.delete({ where: { userId_bookId: { userId: "demo", bookId: "sat" } } });
    assert.deepEqual(await post(learn, start), learningGroup);
    await post(sessions, { action: "end", kind: "LEARN", sessionId: learningGroup.sessionId });
    assert.equal((await post(learn, start)).card, null);
    assert.deepEqual(await post(review, start), reviewGroup);
  });
});
