import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const directory = await mkdtemp(join(tmpdir(), "vocab-memberships-"));
process.env.DATABASE_URL = "file:" + join(directory, "test.db").replaceAll("\\", "/");
const books = await import("../app/api/books/route.ts");
const learn = await import("../app/api/learn/route.ts");
const words = await import("../app/api/words/route.ts");
const { getBook } = await import("../lib/books.ts");
const { db } = await import("../lib/db.ts");
test.before(() => {
  execFileSync(process.execPath, ["scripts/migrate.mjs"]);
  execFileSync(process.execPath, ["--import", "tsx", "prisma/seed.ts"]);
});
test.after(async () => {
  await db.$disconnect();
  await rm(directory, { recursive: true, force: true });
});

async function post(handler, body) {
  const response = await handler(new Request("http://localhost/", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
  assert.ok(response.ok, await response.clone().text());
  return response.json();
}
async function imported() {
  const upload = await import("../app/api/import/xlsx/route.ts");
  const confirm = await import("../app/api/import/xlsx/confirm/route.ts");
  const response = await upload.POST(new Request("http://localhost/", { method: "POST",
    headers: { "x-file-name": "test.xlsx" }, body: await readFile(new URL("../public/templates/wordbook.xlsx", import.meta.url)) }));
  const { bookId } = await post(confirm.POST, await response.json());
  const { units, members } = await detail(bookId);
  return { bookId, units, wordId: members[0].word.id };
}
async function detail(id, view = "units", page = 1) {
  const params = new URLSearchParams({ id, page: String(page) });
  if (view !== null) params.set("view", view);
  const response = await books.GET(new Request("http://localhost/?" + params));
  assert.equal(response.status, 200);
  return response.json();
}
const remove = (id, params) => books.DELETE(new Request("http://localhost/?" + new URLSearchParams({ id, ...params }), { method: "DELETE" }));
const enable = (bookId, enabled) => post(books.POST, { action: "set-enabled", bookId, enabled });
const start = () => post(learn.POST, { action: "start" });

test("未分单元仅列出整书内未分组的词，支持手录、系统词和超过 300 词的分页", async () => {
  const { bookId } = await imported();
  const ungrouped = (page = 1) => detail(bookId, "ungrouped", page);
  assert.deepEqual((await ungrouped()).members, []);
  const entry = { action: "add-word", bookId, spelling: "manual", meaningEn: "by hand" };
  const manual = await post(books.POST, entry);
  assert.equal((await post(books.POST, entry)).added, false);
  const system = { bookId, wordId: "system-predict" };
  await post(words.POST, system);
  assert.equal((await post(words.POST, system)).added, false);
  const wholeBook = await detail(bookId, null);
  assert.deepEqual(wholeBook.members.map(({ word }) => word.spelling), ["hello", "manual", "predict"]);
  const ungroupedBook = await ungrouped();
  assert.deepEqual(ungroupedBook.members.map(({ word }) => word.spelling), ["manual", "predict"]);
  for (const { word } of [...wholeBook.members, ...ungroupedBook.members]) {
    assert.deepEqual(Object.keys(word).sort(), ["id", "meaning", "spelling"]);
  }
  const { units, members } = await detail(bookId);
  assert.deepEqual(members, wholeBook.members);
  for (const unit of units) {
    const [{ word }] = unit.members;
    assert.equal(word.spelling, "hello");
    assert.ok(word.meaningZh);
    assert.ok(word.meaningEn);
  }
  const withMeanings = await getBook("demo", bookId, 1, { ungroupedOnly: true, includeMeanings: true });
  assert.deepEqual(withMeanings.members.map(({ word }) => word.spelling), ["manual", "predict"]);
  const manualWithMeanings = withMeanings.members.find(({ word }) => word.id === manual.id).word;
  assert.equal(manualWithMeanings.meaningEn, "by hand");
  assert.equal(manualWithMeanings.meaningZh, null);
  const rich = await getBook("demo", bookId, 1, { ungroupedOnly: true, includeWordContent: true });
  const systemWord = rich.members.find(({ word }) => word.id === system.wordId).word;
  assert.deepEqual(Object.keys(systemWord).sort(), ["examples", "id", "meaning", "meaningEn", "meaningZh", "phoneticUk", "phoneticUs", "spelling"]);
  assert.equal(rich.members.find(({ word }) => word.id === manual.id).word.meaningEn, "by hand");
  for (const wordId of [manual.id, system.wordId]) assert.equal((await remove(bookId, { wordId })).status, 200);
  assert.deepEqual((await ungrouped()).members, []);

  const entries = Array.from({ length: 305 }, (_, i) => {
    const spelling = "legacy-" + String(i).padStart(3, "0");
    return { id: spelling, spelling, meaning: "历史词条" };
  });
  await db.word.createMany({ data: entries });
  await db.bookWord.createMany({ data: entries.map(({ id }) => ({ bookId, wordId: id })) });
  const first = await ungrouped();
  assert.equal(first.pageCount, 8);
  assert.equal((await ungrouped(8)).members.length, 25);
  const spellings = [];
  for (let page = 1; page <= first.pageCount; page++) {
    spellings.push(...(await ungrouped(page)).members.map(m => m.word.spelling));
  }
  assert.deepEqual(spellings, entries.map(e => e.spelling));
});

test("共享归属须指定所属单元，移除最后一个启用来源才结束当前题", async () => {
  const { bookId, units, wordId } = await imported();
  const foreign = await imported();
  await enable("sat", false);
  await enable(bookId, true);
  const current = await start();
  assert.equal(current.card.wordId, wordId);
  assert.equal((await remove(bookId, { wordId })).status, 409);
  assert.equal((await remove(bookId, { unitId: units[0].id })).status, 400);
  assert.equal((await remove(bookId, { wordId, unitId: foreign.units[0].id })).status, 404);
  assert.equal((await detail(bookId)).units.length, 3);
  for (const [index, unit] of units.entries()) {
    assert.equal((await remove(bookId, { wordId, unitId: unit.id })).status, 200);
    const book = await detail(bookId);
    assert.deepEqual(book.units.map(u => u.id), units.slice(index + 1).map(u => u.id));
    assert.equal(book.members.length, index < 2 ? 1 : 0);
    if (index < 2) assert.deepEqual(await start(), current);
  }
  assert.equal((await start()).card, null);
  assert.equal((await remove(bookId, {})).status, 200);
});

test("停用后移除最后一处单元归属仍可续做原题", async () => {
  const { bookId, units, wordId } = await imported();
  await enable("sat", false);
  await enable(bookId, true);
  const current = await start();
  assert.equal(current.card.wordId, wordId);
  await enable(bookId, false);
  for (const unit of units) assert.equal((await remove(bookId, { wordId, unitId: unit.id })).status, 200);
  assert.deepEqual(await start(), current);
});

test("已学按整书归属筛选，移除所有单元仍保留全部已学和到期复习", async () => {
  const learned = await import("../app/api/learned/route.ts");
  const review = await import("../app/api/review/route.ts");
  const { bookId, wordId, units } = await imported();
  await db.wordProgress.updateMany({ data: { dueOn: null } });
  await db.wordProgress.create({ data: { userId: "demo", wordId, firstLearnedAt: new Date(), stage: 2, dueOn: "2000-01-01" } });
  const items = async (query = "") => (await (await learned.GET(new Request("http://localhost/" + query))).json()).items;
  const filtered = () => items("?bookId=" + bookId);
  const before = await filtered();
  assert.deepEqual(before.map(item => item.wordId), [wordId]);
  for (const [i, unit] of units.entries()) {
    assert.equal((await remove(bookId, { wordId, unitId: unit.id })).status, 200);
    assert.deepEqual(await filtered(), i < 2 ? before : []);
  }
  assert.deepEqual((await items()).find(item => item.wordId === wordId), before[0]);
  assert.equal((await post(review.POST, { action: "start" })).card.wordId, wordId);
});
