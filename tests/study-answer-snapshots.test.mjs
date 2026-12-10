import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("学习与复习使用原题解析", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "vocab-study-snapshot-"));
  process.env.DATABASE_URL = "file:" + join(dir, "study.db").replaceAll("\\", "/");
  process.env.VOCAB_LEARNING_TIME_ZONE = "Asia/Shanghai";
  const { db } = await import("../lib/db.ts");
  t.after(async () => {
    await db.$disconnect();
    await rm(dir, { recursive: true });
  });
  execFileSync(process.execPath, ["scripts/migrate.mjs"]);
  execFileSync(process.execPath, ["--import", "tsx", "prisma/seed.ts"]);

  const books = await import("../app/api/books/route.ts");
  const learn = await import("../app/api/learn/route.ts");
  const review = await import("../app/api/review/route.ts");
  const words = await import("../app/api/words/route.ts");
  const learned = await import("../app/api/learned/route.ts");
  async function request(handler, body, status = 200) {
    const response = await handler(new Request("http://localhost/api", body === undefined ? undefined : {
      method: handler === words.PATCH ? "PATCH" : "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }));
    const data = await response.json();
    assert.equal(response.status, status, JSON.stringify(data));
    return data;
  }
  const toggle = (bookId, enabled) => request(books.POST, { action: "set-enabled", bookId, enabled });
  const start = (route) => request(route.POST, { action: "start" });
  const command = ({ questionId, submissionId }, action) => ({ questionId, submissionId, action });

  await t.test("内置中文样例出题，作答后及重试返回原题解析", async () => {
    await toggle("sat", false);
    await toggle("demo-custom", true);
    const { card, total } = await start(learn);
    assert.equal(total, 1);
    assert.equal(card.wordId, "system-predict");
    assert.equal(card.mode, "choice");
    assert.equal(card.meaning, "预测");
    assert.ok(card.options.includes("证据") || card.options.includes("对比") || card.options.includes("维持")
      || card.options.includes("澄清") || card.options.includes("核实"));
    assert.equal(card.explanation, undefined);

    const answer = { ...command(card, "answer"), answer: "预测" };
    const result = await request(learn.POST, answer);
    assert.deepEqual(result.explanation, { meaningZh: "预测", examples: [] });
    assert.deepEqual(await request(learn.POST, answer), result);
    const items = (await request(learned.GET)).items;
    assert.equal(items.find(({ wordId }) => wordId === card.wordId).firstLearnedAt, result.firstLearnedAt);
    await toggle("demo-custom", false);
  });

  await t.test("旧编辑重建自评题，揭晓、刷新和重试读取同一份双语解析", async () => {
    const { id: bookId } = await request(books.POST, { action: "create", title: "单词自评" }, 201);
    // Match the persisted word that Excel confirmation will produce.
    const examples = [{ sentence: "The water was still." }, { sentence: "Stay still.", translation: "别动。" }];
    await db.word.updateMany({ where: { id: { startsWith: "system-" } }, data: { meaningZh: null } });
    const { id: wordId } = await db.word.create({
      data: {
        id: "custom-still", spelling: "still", meaning: "静止的", meaningZh: "静止的",
        meaningEn: "without moving", phoneticUk: "stɪl", examples, memberships: { create: { bookId } },
      },
    });
    await toggle(bookId, true);

    const { card: original } = await start(learn);
    assert.equal(original.mode, "self-assessment");
    await request(learn.POST, command(original, "reveal"));
    await request(words.PATCH, { wordId, meaning: "不动的" });
    await request(learn.POST, command(original, "reveal"), 409);
    const { card } = await start(learn);
    assert.notEqual(card.questionId, original.questionId);
    assert.equal(card.mode, "self-assessment");
    assert.equal(card.meaning, null);
    assert.equal(card.explanation, undefined);

    const expected = { meaning: "不动的", explanation: { meaningZh: "不动的", meaningEn: "without moving", examples } };
    assert.deepEqual(await request(learn.POST, command(card, "reveal")), expected);
    const { card: refreshed } = await start(learn);
    assert.equal(refreshed.questionId, card.questionId);
    assert.deepEqual(refreshed.explanation, expected.explanation);

    const answer = { ...command(card, "self-assess"), passed: true };
    const result = await request(learn.POST, answer);
    assert.deepEqual(result.explanation, expected.explanation);
    await request(words.PATCH, { wordId, meaning: "静止不动的" });
    assert.deepEqual(await request(learn.POST, answer), result);
    await toggle(bookId, false);
  });

  await t.test("旧通用释义候选排除已归类词", async (t) => {
    const { id: bookId } = await request(books.POST, { action: "create", title: "旧词复习候选" }, 201);
    const legacyId = "custom-review-legacy-predict";
    t.after(() => db.studySession.deleteMany({ where: { kind: "REVIEW", items: { some: { wordId: legacyId } } } }));
    await db.word.create({ data: {
      id: legacyId, spelling: "predict", meaning: "预测", memberships: { create: { bookId } },
    } });
    await db.word.create({ data: {
      id: "custom-review-classified-foresee", spelling: "foresee",
      meaning: "to know beforehand", meaningEn: "to know beforehand", memberships: { create: { bookId } },
    } });
    const day = "2027-02-01";
    t.mock.timers.enable({ apis: ["Date"], now: new Date(day + "T03:00:00Z") });
    await db.wordProgress.updateMany({ data: { dueOn: null } });
    await db.wordProgress.create({ data: {
      userId: "demo", wordId: legacyId, firstLearnedAt: new Date(), dueOn: day,
    } });
    const { card } = await start(review);
    assert.equal(card.wordId, legacyId);
    assert.deepEqual(card.options, []);
    assert.equal(card.mode, "self-assessment");
    await request(review.POST, command(card, "reveal"));
    await request(review.POST, { ...command(card, "self-assess"), passed: true });

    await db.word.create({ data: {
      id: "custom-review-legacy-anticipate", spelling: "anticipate", meaning: "预料",
      meaningZh: " \u3000 ", meaningEn: "", memberships: { create: { bookId } },
    } });
    await db.wordProgress.update({
      where: { userId_wordId: { userId: "demo", wordId: legacyId } }, data: { dueOn: day },
    });
    const { card: withLegacyOption } = await start(review);
    assert.equal(withLegacyOption.wordId, legacyId);
    assert.equal(withLegacyOption.mode, "choice");
    assert.deepEqual(withLegacyOption.options.toSorted(), ["预测", "预料"].toSorted());
    await request(review.POST, { ...command(withLegacyOption, "answer"), answer: "预测" });
  });

  await t.test("英文复习排除同拼写和重复选项，并在作答前仅展示音标", async (t) => {
    const { id: bookId } = await request(books.POST, { action: "create", title: "英文复习" }, 201);
    const entries = [
      { spelling: "swift", meaning: "quick", meaningEn: "quick", phoneticUs: "swɪft" },
      { spelling: "SWIFT", meaning: "a kind of bird", meaningEn: "a kind of bird" },
      { spelling: "quiet", meaning: "silent", meaningEn: "silent" },
      { spelling: "mute", meaning: "silent", meaningEn: "silent" },
      { spelling: "slow", meaning: "慢的", meaningZh: "慢的" },
      { spelling: "old", meaning: "旧的" },
    ];
    for (const [index, entry] of entries.entries()) {
      await db.word.create({ data: {
        id: "custom-review-" + index, ...entry, memberships: { create: { bookId } },
      } });
    }
    t.mock.timers.enable({ apis: ["Date"], now: new Date("2027-02-01T03:00:00Z") });
    await db.wordProgress.updateMany({ data: { dueOn: null } });
    await db.wordProgress.create({ data: {
      userId: "demo", wordId: "custom-review-0", firstLearnedAt: new Date(), dueOn: "2027-02-01",
    } });
    const { card } = await start(review);
    assert.equal(card.mode, "choice");
    assert.deepEqual(card.options.toSorted(), ["quick", "silent"]);
    assert.equal(card.explanation, undefined);
    assert.equal(card.phoneticUs, "swɪft");

    const answer = { ...command(card, "answer"), answer: "quick" };
    const result = await request(review.POST, answer);
    assert.deepEqual(result.explanation, { meaningEn: "quick", examples: [] });
    await request(words.PATCH, { wordId: card.wordId, meaning: "very fast" });
    assert.deepEqual(await request(review.POST, answer), result);
    assert.equal((await start(review)).card, null);
    t.mock.timers.setTime(Date.parse(result.dueOn + "T03:00:00Z"));
    const next = (await start(review)).card;
    assert.equal(next.meaning, "very fast");
    assert.deepEqual(next.options.toSorted(), ["silent", "very fast"]);
  });

  await t.test("旧通用释义保持原文，可揭晓和重试且省略解析字段", async () => {
    const { id: bookId } = await request(books.POST, { action: "create", title: "旧词兼容" }, 201);
    const meaning = "  旧释义原文  ";
    await db.word.create({ data: {
      id: "custom-legacy", spelling: "legacy", meaning, memberships: { create: { bookId } },
    } });
    await toggle(bookId, true);
    const { card } = await start(learn);
    assert.equal(card.mode, "self-assessment");
    assert.deepEqual(await request(learn.POST, command(card, "reveal")), { meaning });
    assert.equal((await start(learn)).card.meaning, meaning);
    const answer = { ...command(card, "self-assess"), passed: true };
    const result = await request(learn.POST, answer);
    assert.equal(result.meaning, meaning);
    assert.equal(result.explanation, undefined);
    assert.deepEqual(await request(learn.POST, answer), result);
  });

  await t.test("迁移前生成的题继续使用当时的主释义", async () => {
    const { id: bookId } = await request(books.POST, { action: "create", title: "旧题续做" }, 201);
    const wordId = "custom-legacy-question";
    await db.word.create({ data: {
      id: wordId, spelling: "past", meaning: "旧题释义", meaningZh: "已有中文", meaningEn: "existing English",
      memberships: { create: { bookId } },
    } });
    const { items: [{ questions: [original] }] } = await db.studySession.create({
      data: { userId: "demo", kind: "LEARN", items: { create: {
        wordId, position: 0, questions: { create: { options: [], meaning: "旧题释义", meaningVersion: 1 } },
      } } },
      include: { items: { include: { questions: true } } },
    });
    const { card } = await start(learn);
    assert.equal(card.questionId, original.id);
    assert.deepEqual(await request(learn.POST, command(card, "reveal")), { meaning: "旧题释义" });
    const answer = { ...command(card, "self-assess"), passed: true };
    const result = await request(learn.POST, answer);
    assert.equal(result.meaning, "旧题释义");
    assert.equal(result.explanation, undefined);
    assert.deepEqual(await request(learn.POST, answer), result);
  });
});
