import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import { cp, mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

async function request(route, body, status = 200, { method = "POST", path = "" } = {}) {
  const response = await route(new Request("http://localhost/" + path, {
    method,
    ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}),
  }));
  const data = await response.json();
  assert.equal(response.status, status, JSON.stringify(data));
  if (status === 409) assert.deepEqual(Object.keys(data), [method === "DELETE" ? "error" : "message"]);
  return data;
}

const cursor = ({ sessionId, round, revision }) => ({ sessionId, round, revision });
const ref = ({ questionId, submissionId }) => ({ questionId, submissionId });
const answer = (card, value) => ({ ...ref(card), action: "answer", answer: value });
const start = { action: "start" };

test("新词分轮学习的阶段、接口隔离和词条维护", async t => {
  const workspace = await mkdtemp(join(tmpdir(), "vocab-learn-rounds-"));
  process.env.DATABASE_URL = "file:" + join(workspace, "rounds.db").replaceAll("\\", "/");
  process.env.VOCAB_LEARNING_TIME_ZONE = "Asia/Shanghai";
  let db;
  t.after(async () => {
    await db?.$disconnect();
    await rm(workspace, { recursive: true });
  });
  const schema = join(workspace, "schema.prisma");
  const migrations = join(workspace, "migrations");
  await mkdir(migrations);
  await cp("prisma/schema.prisma", schema);
  for (const name of await readdir("prisma/migrations")) {
    if (name < "20261210130000_learn_rounds" || name === "migration_lock.toml") {
      await cp(join("prisma/migrations", name), join(migrations, name), { recursive: true });
    }
  }
  const preUpgrade = new DatabaseSync(join(workspace, "rounds.db"));
  try {
    execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy", "--schema", schema]);
    preUpgrade.exec(`
      INSERT INTO "User" (id, displayName) VALUES ('demo', '演示');
      INSERT INTO "Book" (id, title, kind, ownerId) VALUES ('pre-round-book', '升级词书', 'CUSTOM', 'demo');
      INSERT INTO "EnabledBook" (bookId, userId) VALUES ('pre-round-book', 'demo');
      INSERT INTO "Word" (id, spelling, meaning) VALUES
        ('pre-round-learn', 'before-rounds', '原学习释义'),
        ('pre-round-review', 'before-review', '原复习释义'),
        ('pre-round-next', 'after-rounds', '下一组释义');
      INSERT INTO "BookWord" (bookId, wordId) VALUES
        ('pre-round-book', 'pre-round-learn'), ('pre-round-book', 'pre-round-next');
      INSERT INTO "WordProgress" (userId, wordId, firstLearnedAt, dueOn, stage)
        VALUES ('demo', 'pre-round-review', 1700000000000, '2020-01-01', 2);
      INSERT INTO "StudySession" (id, userId, kind, active) VALUES
        ('old-learn', 'demo', 'LEARN', 1), ('old-review', 'demo', 'REVIEW', 1);
      INSERT INTO "StudyItem" (id, sessionId, wordId, position) VALUES
        ('old-learn-item', 'old-learn', 'pre-round-learn', 0), ('old-review-item', 'old-review', 'pre-round-review', 0);
      INSERT INTO "StudyQuestion" (id, itemId, submissionId, options, meaning, meaningVersion, revealedAt) VALUES
        ('old-learn-q', 'old-learn-item', 'old-learn-s', '["干扰项","原学习释义"]', '原学习释义', 1, NULL),
        ('old-review-q', 'old-review-item', 'old-review-s', '[]', '原复习释义', 1, 1700000000000);
    `);
  } finally {
    preUpgrade.close();
  }
  execFileSync(process.execPath, ["scripts/migrate.mjs"]);
  ({ db } = await import("../lib/db.ts"));
  const { POST: rounds } = await import("../app/api/learn/rounds/route.ts");
  const { POST: learn } = await import("../app/api/learn/route.ts");
  const { POST: review } = await import("../app/api/review/route.ts");
  const { POST: sessions } = await import("../app/api/sessions/route.ts");
  const books = await import("../app/api/books/route.ts");
  const words = await import("../app/api/words/route.ts");
  const act = (input, status) => request(rounds, input, status);
  const resume = () => act({ action: "resume" });
  const step = (state, action, fields, status) => act({ action, ...cursor(state), ...fields }, status);
  const visit = (state, itemId) => step(state, "visit", { itemId });
  const end = (sessionId, kind = "LEARN", status) => request(sessions, { action: "end", kind, sessionId }, status);
  const create = async title => (await request(books.POST, { action: "create", title }, 201)).id;
  const add = (bookId, spelling, fields) => request(books.POST, { action: "add-word", bookId, spelling, ...fields }, 201);
  const enable = (bookId, enabled = true) => request(books.POST, { action: "set-enabled", bookId, enabled });
  const edit = (wordId, meaning) => request(words.PATCH, { wordId, meaning }, 200, { method: "PATCH" });
  const remove = (bookId, wordId) => request(books.DELETE, undefined, 200, {
    method: "DELETE", path: "?" + new URLSearchParams({ id: bookId, wordId }),
  });
  const progress = wordId => db.wordProgress.findUnique({ where: { userId_wordId: { userId: "demo", wordId } } });
  const begin = async state => {
    while (state.nextItemId) state = await visit(state, state.nextItemId);
    return step(state, "start-test");
  };
  async function fixture(title, fields) {
    await db.studySession.deleteMany();
    await db.enabledBook.deleteMany();
    const bookId = await create(title);
    const entries = [];
    for (const [spelling, meanings] of fields) {
      entries.push({ ...await add(bookId, spelling, meanings), ...meanings });
    }
    await enable(bookId);
    return { bookId, entries };
  }

  await t.test("升级后继续指定旧组，过期的旧组请求不能另开旧组", async () => {
    assert.deepEqual(await resume(), { phase: "legacy", sessionId: "old-learn" });
    const handoff = { action: "resume-legacy", sessionId: "old-learn" };
    const legacy = await request(learn, handoff);
    assert.equal(legacy.sessionId, "old-learn");
    assert.deepEqual(ref(legacy.card), { questionId: "old-learn-q", submissionId: "old-learn-s" });
    assert.deepEqual(legacy.card.options, ["干扰项", "原学习释义"]);
    assert.deepEqual(await request(learn, handoff), legacy);
    const reviewState = await request(review, start);
    assert.equal(reviewState.sessionId, "old-review");
    assert.deepEqual(ref(reviewState.card), { questionId: "old-review-q", submissionId: "old-review-s" });
    assert.equal(reviewState.card.meaning, "原复习释义");
    const previous = await progress("pre-round-review");
    assert.equal(previous.dueOn, "2020-01-01");
    assert.equal(previous.stage, 2);
    assert.equal((await request(learn, answer(legacy.card, "原学习释义"))).finished, true);
    await request(learn, handoff, 409);
    const next = await resume();
    assert.equal(next.phase, "study");
    assert.notEqual(next.sessionId, "old-learn");
    assert.equal(next.card.wordId, "pre-round-next");
    assert.deepEqual(await progress("pre-round-review"), previous);
    assert.deepEqual(await request(review, start), { ...reviewState, todayLearned: reviewState.todayLearned + 1 });
  });

  await t.test("浏览门槛、无逐题反馈、错词再测、并发及推进重试", async t => {
    t.mock.timers.enable({ apis: ["Date"], now: new Date("2100-01-01T03:00:00Z") });
    const shuffle = t.mock.method(crypto, "randomInt", size => size - 1);
    syncBuiltinESMExports();
    t.after(() => { shuffle.mock.restore(); syncBuiltinESMExports(); });
    const { bookId, entries } = await fixture("分轮首组", [
      ["roundalpha", { meaningZh: "甲" }], ["roundbeta", { meaningZh: "乙" }],
    ]);
    const meanings = new Map(entries.map(({ id, meaningZh }) => [id, meaningZh]));
    const [initial, otherTab] = await Promise.all([resume(), resume()]);
    assert.deepEqual(initial, otherTab);
    assert.equal(initial.phase, "study");
    assert.equal(initial.canStartTest, false);
    await step(initial, "start-test", {}, 409);
    const next = await visit(initial, initial.nextItemId);
    const back = await visit(next, next.previousItemId);
    assert.equal(back.card.itemId, initial.card.itemId);
    assert.equal(back.canStartTest, true);
    await step(initial, "start-test", {}, 409);
    shuffle.mock.mockImplementation(() => 0);
    const first = await step(back, "start-test");
    assert.equal(first.phase, "test");
    assert.equal(first.card.wordId, next.card.wordId);
    assert.equal(first.card.mode, "choice");
    assert.ok(!("meaning" in first.card) && !("explanation" in first.card) && !("correct" in first));
    assert.deepEqual(await resume(), first);
    const previous = await db.studySession.findUnique({ where: { id: first.sessionId }, include: { items: true } });
    const wrong = answer(first.card, first.card.options.find(value => value !== meanings.get(first.card.wordId)));
    await request(learn, start, 409);
    await request(learn, { ...ref(first.card), action: "reveal" }, 409);
    await request(learn, { ...ref(first.card), action: "self-assess", passed: true }, 409);
    await request(learn, wrong, 409);
    await end(first.sessionId, "LEARN", 409);
    assert.deepEqual(await db.studySession.findUnique({ where: { id: first.sessionId }, include: { items: true } }), previous);
    const responses = await Promise.all([act(wrong), act(wrong)]);
    const submitted = responses.find(response => response.phase === "test");
    const retry = responses.find(response => response.phase === "replayed-answer");
    assert.ok(submitted && retry);
    const { answeredQuestion, ...second } = submitted;
    assert.deepEqual(answeredQuestion, { ...ref(first.card), sessionId: first.sessionId, round: 1 });
    assert.deepEqual(retry.answeredQuestion, answeredQuestion);
    assert.equal(submitted.answerFeedback, undefined);
    assert.equal(retry.result.correct, false);
    assert.equal(retry.result.meaning, meanings.get(first.card.wordId));
    assert.deepEqual(retry.state, second);
    assert.equal(second.phase, "test");
    assert.notEqual(second.card.wordId, first.card.wordId);
    assert.ok(!("correct" in second) && !("mistakes" in second));
    await request(learn, wrong, 409);
    assert.equal(await progress(first.card.wordId), null);
    const right = answer(second.card, meanings.get(second.card.wordId));
    await act(right);
    const mistakes = await resume();
    assert.equal(mistakes.phase, "mistakes");
    assert.equal(mistakes.todayLearned, 1);
    assert.deepEqual(mistakes.mistakes.map(({ wordId, meaning }) => [wordId, meaning]),
      [[first.card.wordId, meanings.get(first.card.wordId)]]);
    assert.equal((await progress(second.card.wordId)).dueOn, "2100-01-02");
    await step(mistakes, "next-group", {}, 409);
    const again = await step(mistakes, "continue");
    await step(mistakes, "continue", {}, 409);
    assert.equal(again.round, 2);
    assert.equal(again.card.wordId, first.card.wordId);
    const retest = await step(again, "start-test");
    assert.notDeepEqual(ref(retest.card), ref(first.card));
    const finish = answer(retest.card, meanings.get(first.card.wordId));
    const { answeredQuestion: finalQuestion, ...done } = await act(finish);
    assert.deepEqual(finalQuestion, { ...ref(retest.card), sessionId: retest.sessionId, round: 2 });
    assert.equal(done.phase, "complete");
    assert.equal(done.completed, 2);
    const finalReplay = await act(finish);
    assert.equal(finalReplay.phase, "replayed-answer");
    assert.deepEqual(finalReplay.answeredQuestion, finalQuestion);
    assert.deepEqual(finalReplay.state, done);
    assert.deepEqual(await resume(), done);
    assert.equal(await db.studySession.count(), 1);

    const successor = await add(bookId, "roundgamma", { meaningZh: "丙" });
    const [newGroup, sameGroup] = await Promise.all([step(done, "next-group"), step(done, "next-group")]);
    assert.deepEqual(newGroup, sameGroup);
    assert.notEqual(newGroup.sessionId, done.sessionId);
    assert.equal(newGroup.card.wordId, successor.id);
    const quiz = await begin(newGroup);
    const finished = await act(answer(quiz.card, "丙"));
    const empty = await step(finished, "next-group");
    assert.deepEqual(empty, { phase: "empty", dailyPlan: {
      status: "no-plan", autonomousGoal: null, autonomousPassed: 3, canContinueAutonomous: false,
    } });
    await add(bookId, "rounddelta", { meaningZh: "丁" });
    assert.deepEqual(await step(finished, "next-group"),
      { ...empty, dailyPlan: { ...empty.dailyPlan, canContinueAutonomous: true } });
    await step(done, "next-group", {}, 409);
    await request(learn, finish, 409);
    await end(done.sessionId, "LEARN", 409);

    const remaining = await resume();
    await remove(bookId, remaining.card.wordId);
    const skipped = await resume();
    assert.equal(skipped.sessionId, remaining.sessionId);
    assert.equal(skipped.phase, "complete");
    assert.equal(skipped.completed, 0);
  });

  await t.test("释义重建自评题、续做和移除最后一项", async () => {
    const { bookId, entries: [entry] } = await fixture("独立自评", [["lonelyround", { meaningEn: "only" }]]);
    const study = await resume();
    const first = await step(study, "start-test");
    assert.equal(first.card.mode, "self-assessment");
    assert.ok(!("meaning" in first.card));
    const reveal = card => act({ ...ref(card), action: "reveal" });
    const assessment = card => ({ ...ref(card), action: "self-assess", passed: false });
    await act(assessment(first.card), 409);
    const revealed = await reveal(first.card);
    assert.equal(revealed.card.meaning, "only");
    assert.deepEqual(await resume(), revealed);
    await edit(entry.id, "updated");
    const replacement = await resume();
    assert.notDeepEqual(ref(first.card), ref(replacement.card));
    assert.equal(replacement.card.wordId, first.card.wordId);
    assert.ok(!("meaning" in replacement.card));
    await act(assessment(first.card), 409);
    await reveal(replacement.card);
    const mistakes = await act(assessment(replacement.card));
    assert.equal(mistakes.mistakes[0].meaning, "updated");
    await remove(bookId, entry.id);
    const done = await resume();
    assert.equal(done.sessionId, study.sessionId);
    assert.equal(done.phase, "complete");
    assert.equal(done.completed, 0);
    assert.equal(await progress(entry.id), null);
  });

  await t.test("浏览与测试按原序跳过移除项，已答快照和共享来源保留", async () => {
    const { bookId, entries } = await fixture("维护", [
      ["roundone", { meaningZh: "甲" }], ["roundtwo", { meaningZh: "乙" }], ["roundthree", { meaningZh: "丙" }],
    ]);
    const shared = await create("共享来源");
    for (const { id } of entries) await db.bookWord.create({ data: { bookId: shared, wordId: id } });
    await enable(shared);
    const study = await resume();
    await remove(bookId, study.card.wordId);
    assert.deepEqual(await resume(), study);
    await enable(bookId, false);
    assert.deepEqual(await resume(), study);
    await enable(bookId);
    await remove(shared, study.card.wordId);
    const advanced = await resume();
    assert.equal(advanced.card.itemId, study.nextItemId);
    assert.equal(advanced.card.wordId === study.card.wordId, false);
    const first = await begin(advanced);
    const meanings = new Map(entries.map(({ id, meaningZh }) => [id, meaningZh]));
    const wrong = answer(first.card, first.card.options.find(value => value !== meanings.get(first.card.wordId)));
    const second = await act(wrong);
    await edit(first.card.wordId, "已答词的新释义");
    await edit(second.card.wordId, "待答词的新释义");
    const replacement = await resume();
    assert.equal(replacement.card.wordId, second.card.wordId);
    assert.notEqual(replacement.card.questionId, second.card.questionId);
    await act(answer(second.card, meanings.get(second.card.wordId)), 409);
    await remove(shared, second.card.wordId);
    await remove(bookId, second.card.wordId);
    const mistakes = await resume();
    assert.equal(mistakes.phase, "mistakes");
    assert.equal(mistakes.mistakes[0].meaning, meanings.get(first.card.wordId));
    assert.equal(await progress(second.card.wordId), null);
  });

  await t.test("旧组与复习仍由原入口继续", async () => {
    const { entries: [entry] } = await fixture("兼容旧组", [
      ["legacyround", { meaningEn: "legacy" }],
    ]);
    const legacy = await request(learn, start);
    assert.equal((await resume()).phase, "legacy");
    await step({ sessionId: legacy.sessionId, round: 1, revision: 0 }, "start-test", {}, 409);
    await act({ ...ref(legacy.card), action: "reveal" }, 409);
    const oldReveal = await request(learn, { ...ref(legacy.card), action: "reveal" });
    assert.equal(oldReveal.meaning, "legacy");
    await request(learn, { ...ref(legacy.card), action: "self-assess", passed: true });
    await db.wordProgress.update({ where: { userId_wordId: { userId: "demo", wordId: entry.id } }, data: { dueOn: "2000-01-01" } });
    const due = await request(review, start);
    const resumeReview = await request(review, { ...ref(due.card), action: "reveal" });
    assert.equal(resumeReview.meaning, "legacy");
    assert.equal((await request(review, { ...ref(due.card), action: "self-assess", passed: true })).correct, true);
    await end(due.sessionId, "REVIEW");
  });
});
