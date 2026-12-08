import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("整理自建词书和已学词", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "vocab-maintenance-"));
  process.env.DATABASE_URL = "file:" + join(dir, "maintenance.db").replaceAll("\\", "/");
  process.env.VOCAB_LEARNING_TIME_ZONE = "Asia/Shanghai";
  let db;
  t.after(async () => {
    await db?.$disconnect();
    await rm(dir, { recursive: true });
  });
  execFileSync(process.execPath, ["scripts/migrate.mjs"]);
  execFileSync(process.execPath, ["--import", "tsx", "prisma/seed.ts"]);
  ({ db } = await import("../lib/db.ts"));
  const words = await import("../app/api/words/route.ts");
  const books = await import("../app/api/books/route.ts");
  const { GET: learned } = await import("../app/api/learned/route.ts");
  const { POST: learn } = await import("../app/api/learn/route.ts");
  const { POST: review } = await import("../app/api/review/route.ts");
  const firstLearnedAt = "2027-03-01T08:00:00.000Z";
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2027-03-02T08:00:00Z") });
  await db.wordProgress.updateMany({ data: { dueOn: null } });

  async function request(handler, { method = "POST", path = "/", body, status = 200 } = {}) {
    const response = await handler(new Request("http://localhost" + path, {
      method,
      ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    }));
    const data = await response.json();
    assert.equal(response.status, status, JSON.stringify(data));
    return data;
  }
  const start = (handler) => request(handler, { body: { action: "start" } });
  const ref = ({ questionId, submissionId }) => ({ questionId, submissionId });
  const edit = (wordId, meaning, status = 200) => request(words.PATCH, { method: "PATCH", body: { wordId, meaning }, status });
  const createBook = async (title) => (await request(books.POST, { body: { action: "create", title }, status: 201 })).id;
  const add = async (bookId, spelling, meaning) => (await request(books.POST, {
    body: { action: "add-word", bookId, spelling, meaning }, status: 201,
  })).id;
  const remove = (bookId, wordId, status = 200) => request(books.DELETE, {
    method: "DELETE", path: "/?" + new URLSearchParams({ id: bookId, ...(wordId && { wordId }) }), status,
  });

  await t.test("编辑重出选择题，旧作答失效，已保存的答题重试仍返回原题结果", async () => {
    const firstBook = await createBook("复习用词书");
    const secondBook = await createBook("同拼写词书");
    const wordId = await add(firstBook, "Lucid", "明白的");
    await add(firstBook, "bright", "明亮的");
    await add(secondBook, "lucid", "清醒的");
    await db.bookWord.create({ data: { bookId: secondBook, wordId } });
    await db.wordProgress.create({
      data: { userId: "demo", wordId, firstLearnedAt, dueOn: "2027-03-02", stage: 1 },
    });
    const original = await start(review);
    assert.equal(original.card.mode, "choice");
    assert.equal(original.card.wordId, wordId);
    const oldAnswer = { ...ref(original.card), action: "answer", answer: "明白的" };
    await edit(wordId, " 清醒的 ", 409);
    await edit("system-predict", "私改", 404);
    assert.deepEqual(await start(review), original);

    await edit(wordId, " 清晰的 ");
    const stale = await request(review, { body: oldAnswer, status: 409 });
    assert.match(stale.message, /词义已更新/);
    const rebuilt = await start(review);
    assert.equal(rebuilt.sessionId, original.sessionId);
    assert.equal(rebuilt.card.wordId, wordId);
    assert.notEqual(rebuilt.card.questionId, original.card.questionId);
    assert.ok(rebuilt.card.options.includes("清晰的"));
    assert.ok(!rebuilt.card.options.includes("明白的"));
    const savedRequest = { ...ref(rebuilt.card), action: "answer", answer: "清晰的" };
    const saved = await request(review, { body: savedRequest });
    assert.equal(saved.dueOn, "2027-03-06");
    await edit(wordId, "浅显的");
    assert.deepEqual(await request(review, { body: savedRequest }), saved);
    const { items } = await request(learned, { method: "GET" });
    assert.deepEqual(items.find((item) => item.wordId === wordId), { wordId, meaning: "浅显的", spelling: "Lucid", firstLearnedAt });
    t.mock.timers.setTime(Date.parse("2027-03-06T08:00:00Z"));
    const next = await start(review);
    assert.equal(next.card.wordId, wordId);
    const nextResult = await request(review, { body: { ...ref(next.card), action: "answer", answer: "浅显的" } });
    assert.equal(nextResult.dueOn, "2027-03-13");
  });

  await t.test("移除最后一个来源后，已学词仍能编辑和复习，自评需重新揭晓", async () => {
    const bookId = await createBook("孤立已学词");
    const wordId = await add(bookId, "orphan", "旧词义");
    await db.wordProgress.create({
      data: { userId: "demo", wordId, firstLearnedAt, dueOn: "2027-03-06" },
    });
    const before = await start(review);
    assert.equal(before.card.mode, "self-assessment");
    assert.equal(before.card.wordId, wordId);
    assert.deepEqual(await request(review, { body: { ...ref(before.card), action: "reveal" } }), { meaning: "旧词义" });
    await remove(bookId, wordId);
    const filtered = await request(learned, { method: "GET", path: "/?bookId=" + bookId });
    assert.deepEqual(filtered.items, []);

    await edit(wordId, "新词义");
    assert.match((await request(review, {
      body: { ...ref(before.card), action: "self-assess", passed: true }, status: 409,
    })).message, /词义已更新/);
    const after = await start(review);
    assert.equal(after.sessionId, before.sessionId);
    assert.notEqual(after.card.questionId, before.card.questionId);
    assert.equal(after.card.wordId, wordId);
    assert.equal(after.card.mode, "self-assessment");
    assert.equal(after.card.meaning, null);
    await request(review, { body: { ...ref(after.card), action: "self-assess", passed: true }, status: 409 });
    assert.deepEqual(await request(review, { body: { ...ref(after.card), action: "reveal" } }), { meaning: "新词义" });
    assert.equal((await request(review, { body: { ...ref(after.card), action: "self-assess", passed: true } })).dueOn, "2027-03-08");
    const all = await request(learned, { method: "GET" });
    assert.deepEqual(all.items.find((item) => item.wordId === wordId), { wordId, spelling: "orphan", meaning: "新词义", firstLearnedAt });
  });

  await t.test("移除或删书后只跳过失去来源的词，保留已保存结果且当前组不补抽", async () => {
    const firstBook = await createBook("待删除");
    const secondBook = await createBook("其余来源");
    await add(firstBook, "sturdy", "结实的");
    await add(firstBook, "vivid", "生动的");
    const enable = (bookId, enabled) => request(books.POST, { body: { action: "set-enabled", bookId, enabled } });
    await enable("sat", false);
    await enable(firstBook, true);
    const group = await start(learn);
    assert.equal(group.total, 2);
    const wrongRequest = {
      ...ref(group.card), action: "answer", answer: group.card.options.find((option) => option !== group.card.meaning),
    };
    const missed = await request(learn, { body: wrongRequest });
    assert.equal(missed.correct, false);
    const pending = await start(learn);
    assert.notEqual(pending.card.wordId, group.card.wordId);
    await db.bookWord.create({ data: { bookId: secondBook, wordId: group.card.wordId } });
    const extra = await add(secondBook, "vacant", "空着的");
    await enable(secondBook, true);

    await remove(firstBook, pending.card.wordId);
    await request(learn, { body: { ...ref(pending.card), action: "answer", answer: pending.card.meaning }, status: 409 });
    const remaining = await start(learn);
    assert.equal(remaining.sessionId, group.sessionId);
    assert.equal(remaining.card.wordId, group.card.wordId);
    assert.equal(remaining.total, 1);
    assert.equal(remaining.completed, 0);

    const before = await request(learned, { method: "GET" });
    await db.bookWord.create({ data: { bookId: firstBook, wordId: before.items[0].wordId } });
    await remove(firstBook);
    await remove("sat", undefined, 404);
    assert.deepEqual(await request(learned, { method: "GET" }), before);
    assert.deepEqual(await start(learn), remaining);

    await remove(secondBook, remaining.card.wordId);
    assert.deepEqual(await request(learn, { body: wrongRequest }), missed);
    const next = await start(learn);
    assert.notEqual(next.sessionId, group.sessionId);
    assert.equal(next.card.wordId, extra);
    assert.equal(next.total, 1);
    await remove(secondBook);
    await request(learn, { body: { ...ref(next.card), action: "reveal" }, status: 409 });
    assert.equal((await start(learn)).card, null);
  });

  await t.test("编辑使已揭晓的自评复位，保留该题自评方式", async () => {
    const bookId = await createBook("同义词");
    const wordId = await add(bookId, "calm", "平静");
    await add(bookId, "quiet", "平静");
    await db.wordProgress.create({
      data: { userId: "demo", wordId, firstLearnedAt, dueOn: "2027-03-06" },
    });
    const { card } = await start(review);
    assert.equal(card.mode, "self-assessment");
    await request(review, { body: { ...ref(card), action: "reveal" } });
    await edit(wordId, "冷静");
    const rebuilt = await start(review);
    assert.equal(rebuilt.card.mode, "self-assessment");
    assert.equal(rebuilt.card.meaning, null);
    assert.notEqual(rebuilt.card.questionId, card.questionId);
  });

  await t.test("移除已停用的来源不会跳过因停用而保留的组内词", async () => {
    const source = await createBook("原启用来源");
    const other = await createBook("已停用的额外来源");
    const wordId = await add(source, "steady", "稳定的");
    await db.bookWord.create({ data: { bookId: other, wordId } });
    const enable = (enabled) => request(books.POST, { body: { action: "set-enabled", bookId: source, enabled } });
    await enable(true);
    const group = await start(learn);
    assert.equal(group.card.wordId, wordId);
    await enable(false);
    await remove(other, wordId);
    assert.deepEqual(await start(learn), group);
  });
});
