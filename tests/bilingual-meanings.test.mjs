import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("七列内容比较保留语种、音标和有序例句配对", async () => {
  const { sameWordContent } = await import("../lib/custom-word.ts");
  const word = {
    spelling: " Station ", phoneticUk: " ˈsteɪʃən ", phoneticUs: "ˈsteɪʃən", meaningZh: " 车站 ", meaningEn: " a stop ",
    examples: [{ sentence: " We are at the station. ", translation: " - " }, {
      sentence: "The train left the station.", translation: " 列车驶离车站。 ",
    }],
  };
  const clean = {
    spelling: "sTATION", phoneticUk: "ˈsteɪʃən", phoneticUs: "ˈsteɪʃən", meaningZh: "车站", meaningEn: "a stop",
    examples: [{ sentence: "We are at the station." }, {
      sentence: "The train left the station.", translation: "列车驶离车站。",
    }],
  };
  assert.equal(sameWordContent(word, clean), true);
  assert.equal(sameWordContent(word, { ...clean, phoneticUs: "" }), false);
  assert.equal(sameWordContent(word, { ...clean, meaningEn: "" }), false);
  assert.equal(sameWordContent(word, { ...clean, examples: clean.examples.toReversed() }), false);
  assert.equal(sameWordContent(word, { ...clean, examples: [
    { ...clean.examples[0], translation: "列车驶离车站。" }, { sentence: clean.examples[1].sentence },
  ] }), false);
  const legacy = { spelling: "Station", meaning: "车站" };
  assert.equal(sameWordContent(legacy, { spelling: "station", meaningZh: "车站" }), true);
  assert.equal(sameWordContent(legacy, { spelling: "station", meaningZh: "车站", phoneticUk: "ˈsteɪʃən" }), false);
  assert.equal(sameWordContent(
    { spelling: "station", meaningZh: "same" }, { spelling: "station", meaningEn: "same" },
  ), false);
});

test("手动录入和旧释义编辑兼容双语词", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "vocab-bilingual-"));
  process.env.DATABASE_URL = "file:" + join(dir, "words.db").replaceAll("\\", "/");
  process.env.VOCAB_LEARNING_TIME_ZONE = "Asia/Shanghai";
  const { db } = await import("../lib/db.ts");
  t.after(async () => {
    await db.$disconnect();
    await rm(dir, { recursive: true });
  });
  execFileSync(process.execPath, ["scripts/migrate.mjs"]);
  execFileSync(process.execPath, ["--import", "tsx", "prisma/seed.ts"]);
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2027-04-01T03:00:00Z") });
  const books = await import("../app/api/books/route.ts");
  const words = await import("../app/api/words/route.ts");
  const learn = await import("../app/api/learn/route.ts");
  const review = await import("../app/api/review/route.ts");
  const learned = await import("../app/api/learned/route.ts");
  async function call(handler, body, status = 200, path = "/") {
    const response = await handler(new Request("http://localhost" + path, body === undefined ? undefined : {
      method: handler === words.PATCH ? "PATCH" : "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }));
    const data = await response.json();
    assert.equal(response.status, status, JSON.stringify(data));
    return data;
  }
  const create = async (title) => (await call(books.POST, { action: "create", title }, 201)).id;
  const add = (bookId, spelling, meanings, status = 201) => call(books.POST, { action: "add-word", bookId, spelling, ...meanings }, status);
  const toggle = (bookId, enabled) => call(books.POST, { action: "set-enabled", bookId, enabled });
  const detail = async (bookId, wordId) => (await call(books.GET, undefined, 200, "/?id=" + bookId))
    .members.find(({ word }) => word.id === wordId).word;
  const edit = (wordId, meaning) => call(words.PATCH, { wordId, meaning });
  const ref = ({ questionId, submissionId }) => ({ questionId, submissionId });
  const savedMeanings = (id) => db.word.findUniqueOrThrow({
    where: { id }, select: { meaning: true, meaningZh: true, meaningEn: true },
  });
  await toggle("sat", false);
  const bookId = await create("手录释义");
  const rejected = await add(bookId, "blank", { meaningZh: " ", meaningEn: "" }, 400);
  assert.match(rejected.error, /中文解释或英文解释/);

  for (const entry of [
    { spelling: "crisp", meanings: { meaningEn: "  firm and fresh " }, first: "firm and fresh", edited: "fresh and firm", final: "pleasantly firm" },
    { spelling: "predict", meanings: { meaningZh: " 预测 " }, first: "预测" },
    { spelling: "contrast", meanings: { meaningZh: "对比", meaningEn: "a difference" }, first: "对比", edited: "差异" },
  ]) {
    const { id } = await add(bookId, entry.spelling, entry.meanings);
    assert.equal((await detail(bookId, id)).meaning, entry.first);
    const primary = entry.edited ?? entry.first;
    if (entry.edited) {
      await edit(id, entry.edited);
      assert.equal((await detail(bookId, id)).meaning, entry.edited);
      assert.deepEqual(await savedMeanings(id), entry.meanings.meaningZh
        ? { meaning: primary, meaningZh: primary, meaningEn: entry.meanings.meaningEn }
        : { meaning: primary, meaningZh: null, meaningEn: primary });
    }
    await toggle(bookId, true);
    const { card } = await call(learn.POST, { action: "start" });
    assert.equal(card.wordId, id);
    const answer = card.mode === "choice"
      ? { ...ref(card), action: "answer", answer: primary }
      : { ...ref(card), action: "self-assess", passed: true };
    if (card.mode === "self-assessment") {
      assert.equal((await call(learn.POST, { ...ref(card), action: "reveal" })).meaning, primary);
    } else {
      assert.equal(card.meaning, primary);
    }
    const result = await call(learn.POST, answer);
    assert.equal(result.meaning, primary);
    if (entry.final) {
      await edit(id, entry.final);
      assert.deepEqual(await savedMeanings(id), { meaning: entry.final, meaningZh: null, meaningEn: entry.final });
    }
    const { items } = await call(learned.GET);
    assert.equal(items.find(({ wordId }) => wordId === id).meaning, entry.final ?? primary);
    assert.deepEqual(await call(learn.POST, answer), result);
    await toggle(bookId, false);
  }

  t.mock.timers.setTime(Date.parse("2027-04-02T03:00:00Z"));
  const { total } = await call(review.POST, { action: "start" });
  let reviewedEnglish = false;
  for (let index = 0; index < total; index++) {
    const { card } = await call(review.POST, { action: "start" });
    const primary = card.mode === "self-assessment"
      ? (await call(review.POST, { ...ref(card), action: "reveal" })).meaning : card.meaning;
    if (card.spelling === "crisp") {
      assert.equal(primary, "pleasantly firm");
      reviewedEnglish = true;
    }
    await call(review.POST, card.mode === "self-assessment"
      ? { ...ref(card), action: "self-assess", passed: true }
      : { ...ref(card), action: "answer", answer: primary });
  }
  assert.equal(reviewedEnglish, true);

  const legacyBook = await create("旧手录判重");
  const legacyId = (await add(legacyBook, " Predict ", { meaning: "预测" })).id;
  assert.equal((await add(legacyBook, "pREDICT", { meaningZh: " 预测 " }, 200)).id, legacyId);
  assert.equal((await add(legacyBook, " Predict ", { meaningEn: "预测" }, 200)).id, legacyId);
  assert.notEqual((await add(legacyBook, "predict", { meaningZh: "预测", meaningEn: "predict" })).id, legacyId);
  await edit(legacyId, "旧词修改");
  assert.deepEqual(await savedMeanings(legacyId), { meaning: "旧词修改", meaningZh: null, meaningEn: null });
  const system = (await call(words.GET, undefined, 200, "/?q=predict")).items[0];
  assert.equal(system.id, "system-predict");
  assert.equal((await call(words.POST, { bookId, wordId: system.id }, 201)).wordId, system.id);
  assert.deepEqual(await call(words.POST, { bookId, wordId: system.id }), { wordId: system.id, added: false });

  const freshBook = await create("新初始化的内置词");
  await call(words.POST, { bookId: freshBook, wordId: system.id }, 201);
  await toggle(freshBook, true);
  const { card: freshCard } = await call(learn.POST, { action: "start" });
  assert.equal(freshCard.wordId, system.id);
  const freshAnswer = await call(learn.POST, { ...ref(freshCard), action: "answer", answer: "预测" });
  assert.equal(freshAnswer.meaning, "预测");
  assert.equal((await savedMeanings(system.id)).meaningZh, "预测");
  await toggle(freshBook, false);

  await db.word.update({ where: { id: system.id }, data: { meaningZh: " " } });
  await db.word.update({ where: { id: "system-sustain" }, data: { meaningZh: "持续" } });
  execFileSync(process.execPath, ["--import", "tsx", "prisma/seed.ts"]);
  for (const [spelling, expected] of [["predict", "预测"], ["sustain", "持续"]]) {
    const target = (await call(words.GET, undefined, 200, "/?q=" + spelling)).items[0];
    assert.equal((await savedMeanings(target.id)).meaningZh, expected);
  }
});
