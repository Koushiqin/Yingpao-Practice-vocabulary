import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

async function post(route, payload, status = 200) {
  const response = await route(new Request("http://localhost", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  }));
  const body = await response.json();
  assert.equal(response.status, status, JSON.stringify(body));
  return body;
}

const start = (route) => post(route, { action: "start" });
const action = (name, { questionId, submissionId }) => ({ action: name, questionId, submissionId });
const reveal = (route, card, status) => post(route, action("reveal", card), status);
const assess = (route, card, passed, status) => post(route, { ...action("self-assess", card), passed }, status);

test("单词书通过回忆自评学习并复习", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "vocab-self-assessment-"));
  const file = join(dir, "study.db");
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
  const { POST: books } = await import("../app/api/books/route.ts");
  const { POST: learn } = await import("../app/api/learn/route.ts");
  const { POST: review } = await import("../app/api/review/route.ts");
  const { id: bookId } = await post(books, { action: "create", title: "一个词" }, 201);
  await post(books, { action: "add-word", bookId, spelling: "quagmire", meaning: "困境" }, 201);
  await post(books, { action: "set-enabled", bookId: "sat", enabled: false });
  await post(books, { action: "set-enabled", bookId, enabled: true });

  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-10T03:00:00Z") });
  // Keep the two seeded review examples out of range for the fixed dates below.
  await db.wordProgress.updateMany({ data: { dueOn: "2099-01-01" } });
  const group = await start(learn);
  const { card } = group;
  assert.equal(group.total, 1);
  assert.equal(card.spelling, "quagmire");
  assert.equal(card.mode, "self-assessment");
  assert.equal(card.meaning, null);
  assert.deepEqual(card.options, []);
  await assess(learn, card, true, 409);
  await reveal(review, card, 409);

  const [firstReveal, duplicateReveal] = await Promise.all([reveal(learn, card), reveal(learn, card)]);
  assert.deepEqual(firstReveal, { meaning: "困境" });
  assert.deepEqual(duplicateReveal, firstReveal);
  assert.deepEqual((await start(learn)).card, { ...card, meaning: "困境" });
  const missedLearn = await assess(learn, card, false);
  assert.equal(missedLearn.todayLearned, 0);
  assert.equal(missedLearn.dueOn, null);
  const retryLearn = (await start(learn)).card;
  assert.equal(retryLearn.wordId, card.wordId);
  assert.notEqual(retryLearn.submissionId, card.submissionId);
  assert.equal(retryLearn.meaning, null);
  await reveal(learn, retryLearn);
  const result = await assess(learn, retryLearn, true);
  assert.equal(result.correct, true);
  assert.equal(result.todayLearned, 1);
  assert.equal(result.dueOn, "2026-12-11");
  assert.deepEqual(await assess(learn, retryLearn, true), result);
  await assess(learn, retryLearn, false, 409);
  assert.equal((await start(learn)).card, null);

  const { GET: learned } = await import("../app/api/learned/route.ts");
  const learnedList = new Request("http://localhost/api/learned?bookId=" + bookId);
  const { items } = await (await learned(learnedList)).json();
  assert.deepEqual(items.map(({ wordId }) => wordId), [card.wordId]);

  t.mock.timers.setTime(Date.parse("2026-12-11T15:59:00Z"));
  const due = (await start(review)).card;
  assert.equal(due.wordId, card.wordId);
  assert.equal(due.mode, "self-assessment");
  assert.equal(due.meaning, null);
  await reveal(review, due);
  const missed = await assess(review, due, false);
  assert.equal(missed.correct, false);
  assert.equal(missed.dueOn, "2026-12-11");
  await reveal(review, due, 409);

  t.mock.timers.setTime(Date.parse("2026-12-11T16:01:00Z"));
  const retry = (await start(review)).card;
  assert.equal(retry.wordId, card.wordId);
  assert.equal(retry.meaning, null);
  assert.notEqual(retry.questionId, due.questionId);
  assert.notEqual(retry.submissionId, due.submissionId);
  await reveal(review, retry);
  assert.equal((await start(review)).card.meaning, "困境");
  const [passed, duplicate] = await Promise.all([assess(review, retry, true), assess(review, retry, true)]);
  assert.deepEqual(duplicate, passed);
  assert.equal(passed.correct, true);
  assert.equal(passed.dueOn, "2026-12-13");
  assert.equal((await start(review)).card, null);

  await post(books, { action: "add-word", bookId, spelling: "QUAGMIRE", meaning: "沼泽地" }, 201);
  const synonym = await post(books, { action: "add-word", bookId, spelling: "predicament", meaning: "困境" }, 201);
  await db.wordProgress.create({ data: {
    userId: "demo", wordId: synonym.id, firstLearnedAt: new Date("2026-12-01T03:00:00Z"), dueOn: "2099-01-01",
  } });
  const otherSense = (await start(learn)).card;
  assert.equal(otherSense.spelling.toLowerCase(), "quagmire");
  assert.equal(otherSense.mode, "self-assessment", "同一拼写的另一个合法释义不应作为干扰项");
  await reveal(learn, otherSense);
  await assess(learn, otherSense, true);

  // Exercise 07's membership shape without depending on its in-progress search API.
  await db.bookWord.create({ data: { bookId, wordId: "system-predict" } });
  const linked = (await start(learn)).card;
  assert.equal(linked.wordId, "system-predict");
  assert.equal(linked.mode, "choice");
  assert.ok(linked.options.length > 1);
  await reveal(learn, linked, 400);
});
