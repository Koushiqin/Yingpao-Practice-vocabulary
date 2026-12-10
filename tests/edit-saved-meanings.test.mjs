import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("保存后编辑双语释义", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "vocab-edited-meanings-"));
  process.env.DATABASE_URL = "file:" + join(directory, "words.db").replaceAll("\\", "/");
  execFileSync(process.execPath, ["scripts/migrate.mjs"]);
  execFileSync(process.execPath, ["--import", "tsx", "prisma/seed.ts"]);
  const { db } = await import("../lib/db.ts");
  t.after(async () => {
    await db.$disconnect();
    await rm(directory, { recursive: true });
  });

  const books = await import("../app/api/books/route.ts");
  const words = await import("../app/api/words/route.ts");

  async function request(handler, { path = "/", method = "POST", body, status = 200 } = {}) {
    const response = await handler(new Request("http://localhost" + path, {
      method,
      ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    }));
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    return result;
  }
  const postBook = (body, status = 200) => request(books.POST, { body, status });
  const createBook = async (title) => (await postBook({ action: "create", title }, 201)).id;
  const add = async (bookId, spelling, meanings) =>
    (await postBook({ action: "add-word", bookId, spelling, ...meanings }, 201)).id;
  const edit = (wordId, meanings, status = 200) =>
    request(words.PATCH, { method: "PATCH", body: { wordId, ...meanings }, status });
  const detail = (id) => request(books.GET, { method: "GET", path: "/?id=" + id });

  await t.test("明确归类旧释义，可独立保存和清空任一种解释", async () => {
    const bookId = await createBook("释义归类");
    const wordId = await add(bookId, "quiet", { meaning: "安静的" });
    await edit(wordId, { meaningZh: " ", meaningEn: "" }, 400);
    const result = await edit(wordId, { meaningZh: " 安静的 ", meaningEn: " without much noise " });
    assert.deepEqual(result, { wordId, meaning: "安静的", meaningZh: "安静的", meaningEn: "without much noise" });
    await edit(wordId, { meaningZh: 1, meaningEn: "quiet" }, 400);
    assert.deepEqual(await edit(wordId, { meaningZh: "", meaningEn: "still and quiet" }), {
      wordId, meaning: "still and quiet", meaningZh: null, meaningEn: "still and quiet",
    });
    assert.equal((await detail(bookId)).members.find(({ word }) => word.id === wordId).word.meaning, "still and quiet");
    await edit("system-predict", { meaningZh: "系统词不可编辑", meaningEn: "" }, 404);
  });

  await t.test("同书仅在七列有效内容完全相同时拒绝编辑", async () => {
    const bookId = await createBook("词义冲突");
    const wordId = await add(bookId, "calm", { meaningZh: "平静", meaningEn: "quiet" });
    await add(bookId, "CALM", { meaningZh: "安静", meaningEn: "quiet" });

    await edit(wordId, { meaningZh: "安静", meaningEn: "untroubled" });
    await edit(wordId, { meaningZh: " 安静 ", meaningEn: " quiet " }, 409);
    assert.equal((await detail(bookId)).members.find(({ word }) => word.id === wordId).word.meaning, "安静");
    assert.equal((await edit(wordId, { meaningZh: "安静", meaningEn: "untroubled" })).meaningEn, "untroubled");
  });

  await t.test("只编辑次释义也让旧题失效，保存后重试保留原题解析与排期", async (t) => {
    const { POST: review } = await import("../app/api/review/route.ts");
    const { GET: learned } = await import("../app/api/learned/route.ts");
    const bookId = await createBook("复习释义快照");
    const wordId = await add(bookId, "orchard", { meaningZh: "果园", meaningEn: "fruit garden" });
    const examples = [
      { sentence: "They walked through the orchard.", translation: "他们走过果园。" },
      { sentence: "An old orchard lay behind the house." },
    ];
    const firstLearnedAt = "2027-01-01T02:00:00.000Z";
    await db.word.update({ where: { id: wordId }, data: { examples } });
    await db.wordProgress.updateMany({ data: { dueOn: null } });
    await db.wordProgress.create({ data: { userId: "demo", wordId, firstLearnedAt, dueOn: "2027-01-02" } });
    t.mock.timers.enable({ apis: ["Date"], now: new Date("2027-01-02T02:00:00Z") });

    const start = () => request(review, { body: { action: "start" } });
    const answer = (card) => ({
      action: "answer", questionId: card.questionId, submissionId: card.submissionId, answer: "果园",
    });
    const original = await start();
    assert.equal(original.card.wordId, wordId);
    assert.equal(original.card.mode, "choice");
    await edit(wordId, { meaningZh: "果园", meaningEn: "land planted with fruit trees" });
    assert.match((await request(review, { body: answer(original.card), status: 409 })).message, /词义已更新/);

    const rebuilt = await start();
    assert.equal(rebuilt.sessionId, original.sessionId);
    assert.equal(rebuilt.card.wordId, wordId);
    assert.equal(rebuilt.completed, original.completed);
    assert.notEqual(rebuilt.card.questionId, original.card.questionId);
    const submission = answer(rebuilt.card);
    const saved = await request(review, { body: submission });
    assert.deepEqual(saved.explanation, { meaningZh: "果园", meaningEn: "land planted with fruit trees", examples });
    assert.equal(saved.dueOn, "2027-01-04");
    await edit(wordId, { meaningZh: "果树园", meaningEn: "a place to grow fruit trees" });
    assert.deepEqual(await request(review, { body: submission }), saved);
    const { items } = await request(learned, { method: "GET" });
    assert.equal(items.find((item) => item.wordId === wordId).firstLearnedAt, firstLearnedAt);
    t.mock.timers.setTime(Date.parse("2027-01-04T02:00:00Z"));
    const next = await start();
    assert.equal(next.card.meaning, "果树园");
    const passed = await request(review, { body: { ...answer(next.card), answer: "果树园" } });
    assert.equal(passed.dueOn, "2027-01-08");
  });

  await t.test("确认原版模板后，三个单元共享释义编辑和同一条已学记录", async () => {
    const upload = await import("../app/api/import/xlsx/route.ts");
    const confirm = await import("../app/api/import/xlsx/confirm/route.ts");
    const { POST: learn } = await import("../app/api/learn/route.ts");
    const { GET: learned } = await import("../app/api/learned/route.ts");
    const submitted = await upload.POST(new Request("http://localhost/", {
      method: "POST",
      headers: { "x-file-name": "template.xlsx" },
      body: await readFile(new URL("../public/templates/wordbook.xlsx", import.meta.url)),
    }));
    assert.equal(submitted.status, 200);
    const { bookId } = await request(confirm.POST, { body: await submitted.json() });
    const units = () => request(books.GET, { method: "GET", path: "/?view=units&id=" + bookId });
    const before = (await units()).units;
    assert.deepEqual(before.map(({ name }) => name), ["Unit1", "Unit2", "Unit3"]);
    const wordId = before[0].members[0].word.id;
    assert.deepEqual(before.map(({ members }) => members.map(({ word }) => word.id)), [[wordId], [wordId], [wordId]]);

    await postBook({ action: "set-enabled", bookId: "sat", enabled: false });
    await postBook({ action: "set-enabled", bookId, enabled: true });
    const { total, card } = await request(learn, { body: { action: "start" } });
    assert.equal(total, 1);
    assert.equal(card.wordId, wordId);
    const question = { questionId: card.questionId, submissionId: card.submissionId };
    const finish = card.mode === "choice" ? { action: "answer", answer: card.meaning } : { action: "self-assess", passed: true };
    if (card.mode === "self-assessment") await request(learn, { body: { action: "reveal", ...question } });
    const answer = { ...finish, ...question };
    const first = await request(learn, { body: answer });

    await edit(wordId, { meaningZh: "问候用语", meaningEn: "" });
    const after = (await units()).units;
    assert.deepEqual(after.map(({ id }) => id), before.map(({ id }) => id));
    assert.deepEqual(after.map(({ members }) => members.map(({ word }) => [word.id, word.meaningZh, word.meaningEn])),
      Array.from({ length: 3 }, () => [[wordId, "问候用语", null]]));
    const { items } = await request(learned, { method: "GET", path: "/?bookId=" + bookId });
    assert.deepEqual(items, [{ wordId, meaning: "问候用语", spelling: "hello", firstLearnedAt: first.firstLearnedAt }]);
    assert.deepEqual(await request(learn, { body: answer }), first);
  });
});
