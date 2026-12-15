import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

const day = "2026-12-11";
const at = new Date(day + "T01:00:00Z");
const bookId = "class-vocabulary";
const version = "v1";
const words = Array.from({ length: 500 }, (_, i) => ({
  id: "class-word-" + (500 - i), spelling: "word-" + (500 - i), meaning: "释义 " + (500 - i),
}));

const cursor = ({ sessionId, round, revision }) => ({ sessionId, round, revision });
const ref = ({ questionId, submissionId }) => ({ questionId, submissionId });

async function post(route, body, status = 200) {
  const response = await route(new Request("http://localhost", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  }));
  const data = await response.json();
  if (Array.isArray(status)) assert.ok(status.includes(response.status), JSON.stringify(data));
  else assert.equal(response.status, status, JSON.stringify(data));
  return data;
}

test("学生按老师发布的词书快照学习", async t => {
  const workspace = await mkdtemp(join(tmpdir(), "vocab-teacher-study-"));
  process.env.DATABASE_URL = "file:" + join(workspace, "study.db").replaceAll("\\", "/");
  process.env.VOCAB_IDENTITY_MODE = "host";
  let db;
  t.after(async () => {
    await db?.$disconnect();
    await rm(workspace, { recursive: true, force: true });
  });
  execFileSync(process.execPath, ["scripts/migrate.mjs"]);
  ({ db } = await import("../lib/db.ts"));
  const { POST: publishRoute } = await import("../app/api/host/teacher-tasks/route.ts");
  const { POST: rounds } = await import("../app/api/learn/rounds/route.ts");
  const { POST: settings } = await import("../app/api/sessions/route.ts");
  const { POST: legacy } = await import("../app/api/learn/route.ts");
  const { POST: review } = await import("../app/api/review/route.ts");
  const { default: HomePage } = await import("../app/page.tsx");
  const { default: TasksPage } = await import("../app/teacher-tasks/page.tsx");
  const { requireStudent, withHostStudentResolver } = await import("../lib/student-identity.ts");
  const { withHostTeacherTaskAuthorizer } = await import("../lib/host-teacher-tasks.ts");
  const { listStudentTeacherTasks } = await import("../lib/teacher-tasks.ts");

  await db.word.createMany({ data: words });
  await db.book.create({ data: {
    id: bookId, kind: "SYSTEM", title: "课堂词书",
    members: { createMany: { data: words.map(({ id }) => ({ wordId: id })) } },
    teacherVersions: { create: { version, bookTitle: "课堂词书",
      words: { createMany: { data: words.map(({ id }, i) => ({ position: i + 1, wordId: id })) } },
    } },
  } });

  const as = (hostStudentId, work) => withHostStudentResolver(async () => ({ hostStudentId }), work);
  const owner = id => as(id, requireStudent);
  const publish = (studentId, edits = {}) => withHostTeacherTaskAuthorizer(async () => true, () =>
    post(publishRoute, { taskId: studentId + "-task", bookId, version, startPosition: 1, wordCount: 3,
      plannedDays: 1, startDay: day, publishedAt: "2026-12-10T11:00:00Z", studentIds: [studentId], ...edits }));
  const setCapacity = (id, capacity, kind = "LEARN") => as(id, () => post(settings, { action: "capacity", kind, capacity }));
  const round = (id, input, status) => as(id, () => post(rounds, input, status));
  const open = id => round(id, { action: "resume" });
  const step = (id, state, action, extra = {}) => round(id, { ...cursor(state), action, ...extra });
  const tasks = async (id, now = at) => listStudentTeacherTasks((await owner(id)).userId, now);
  const readPage = (id, page) => as(id, async () => renderToStaticMarkup(await page()));
  const learn = (id, input = { action: "start" }, status) => as(id, () => post(legacy, input, status));
  const revise = (id, input = { action: "start" }, status) => as(id, () => post(review, input, status));
  const choice = (card, answer = card.meaning) => ({ ...ref(card), action: "answer", answer });
  const miss = card => card.options.find(option => option !== card.meaning);

  async function seedOldProgress(id, previous) {
    const { userId } = await owner(id);
    await db.wordProgress.createMany({ data: previous.map(({ id: wordId }, i) => ({
      userId, wordId, firstLearnedAt: new Date("2026-11-01T01:00:00Z"),
      dueOn: "2026-12-0" + (i + 1), stage: 2,
    })) });
  }

  await t.test("same-group answer retries return the saved result and current test cursor", async t => {
    t.mock.timers.enable({ apis: ["Date"], now: at });
    const id = "same-group-replay";
    await publish(id);
    await setCapacity(id, 3);
    let study = await open(id);
    while (study.nextItemId) {
      study = await step(id, study, "visit", { itemId: study.nextItemId });
    }
    const first = await step(id, study, "start-test");
    const meaningFor = card => words.find(word => word.id === card.wordId).meaning;
    const submission = choice(first.card, meaningFor(first.card));
    const expectedFirstAnswer = {
      correct: true, meaning: submission.answer, firstLearnedAt: "2026-12-11T01:00:00.000Z",
      dueOn: "2026-12-12", todayLearned: 1, completed: 1, finished: false,
    };

    // The server committed the answer, but the client never received its response.
    await round(id, submission);
    const second = await open(id);
    assert.equal(second.phase, "test");
    assert.equal(second.position, 2);
    const recovered = await round(id, submission);
    assert.equal(recovered.phase, "replayed-answer");
    assert.deepEqual(recovered.result, expectedFirstAnswer);
    assert.deepEqual(recovered.state, second);
    assert.equal((await tasks(id))[0].passedCount, 1);

    const third = await round(id, choice(second.card, meaningFor(second.card)));
    assert.equal(third.phase, "test");
    assert.equal(third.position, 3);
    t.mock.timers.setTime(new Date("2026-12-12T01:00:00Z").getTime());
    const current = await open(id);
    assert.deepEqual(ref(current.card), ref(third.card));
    const replay = await round(id, submission);
    assert.equal(replay.phase, "replayed-answer");
    assert.deepEqual(replay.result, expectedFirstAnswer);
    assert.deepEqual(replay.state, current);
    assert.equal((await tasks(id))[0].passedCount, 2);
    assert.equal((await revise(id)).total, 2);
  });

  await t.test("只读页面不抽词，并发开组复用同组与发布顺序", async t => {
    t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-10T15:59:00Z") });
    const id = "concurrent";
    await publish(id);
    await setCapacity(id, 1);
    assert.equal((await open(id)).phase, "empty");
    t.mock.timers.setTime(at.getTime());
    await readPage(id, HomePage);
    await readPage(id, TasksPage);
    assert.equal((await tasks(id))[0].todayBatch, null);
    const [first, second] = await Promise.all([open(id), open(id)]);
    assert.equal(first.phase, "study");
    assert.equal(first.card.wordId, words[0].id);
    assert.deepEqual(second, first);
    assert.deepEqual(await open(id), first);
    assert.deepEqual((await tasks(id))[0].todayBatch, { total: 3, passed: 0 });

    const afterMidnight = new Date("2026-12-11T16:01:00Z");
    t.mock.timers.setTime(afterMidnight.getTime());
    assert.deepEqual(await open(id), first);
    const tested = await step(id, first, "start-test");
    await round(id, choice(tested.card, first.card.meaning));
    assert.deepEqual((await tasks(id))[0].todayBatch, { total: 3, passed: 1 });
    const nextDay = (await tasks(id, afterMidnight))[0];
    assert.equal(nextDay.todayBatch, null);
    assert.equal(nextDay.passedCount, 1);
  });

  await t.test("教师通过保留首次学会并移除复习组里的三种待答词", async t => {
    t.mock.timers.enable({ apis: ["Date"], now: at });
    const id = "review-reset";
    await seedOldProgress(id, words.slice(0, 3));
    await publish(id);
    await setCapacity(id, 1);
    const firstReview = await revise(id);
    assert.equal(firstReview.card.wordId, words[0].id);
    const wrongReview = choice(firstReview.card, miss(firstReview.card));
    const savedWrongReview = await revise(id, wrongReview);
    assert.equal(savedWrongReview.correct, false);
    const issued = await revise(id);
    assert.equal(issued.card.wordId, words[1].id);

    const firstTeacher = await learn(id);
    assert.equal(firstTeacher.card.wordId, words[0].id);
    assert.equal((await tasks(id))[0].passedCount, 0);
    assert.equal((await learn(id, choice(firstTeacher.card, miss(firstTeacher.card)))).correct, false);
    assert.equal((await tasks(id))[0].passedCount, 0);
    const reassigned = await learn(id);
    const teacherAnswer = choice(reassigned.card);
    const passed = await learn(id, teacherAnswer);
    assert.equal(passed.firstLearnedAt, "2026-11-01T01:00:00.000Z");
    assert.equal(passed.dueOn, "2026-12-12");
    assert.equal(passed.todayLearned, 0);
    assert.deepEqual(await learn(id, teacherAnswer), passed);
    await publish(id);
    assert.deepEqual((await tasks(id))[0].todayBatch, { total: 3, passed: 1 });
    assert.deepEqual(await revise(id, wrongReview), savedWrongReview);
    assert.deepEqual(ref((await revise(id)).card), ref(issued.card));

    const secondTeacher = await learn(id);
    assert.equal(secondTeacher.card.wordId, words[1].id);
    await learn(id, choice(secondTeacher.card));
    await revise(id, choice(issued.card), 409);
    const thirdTeacher = await learn(id);
    assert.equal(thirdTeacher.card.wordId, words[2].id);
    await learn(id, choice(thirdTeacher.card));
    assert.equal((await revise(id)).card, null);
    assert.equal((await learn(id)).card, null);
    assert.match(await readPage(id, TasksPage), /3 \/ 3 词，剩余 0 词/);

    t.mock.timers.setTime(new Date("2026-12-11T16:00:00Z").getTime());
    const nextReview = await revise(id);
    assert.notEqual(nextReview.sessionId, firstReview.sessionId);
    assert.equal(nextReview.total, 3);
    const nextPass = await revise(id, choice(nextReview.card));
    assert.equal(nextPass.dueOn, "2026-12-14");
  });

  await t.test("下一组开始后可取回同一答题结果，当前卡和进度保持不变", async t => {
    t.mock.timers.enable({ apis: ["Date"], now: at });
    const id = "round-replay";
    await publish(id);
    await setCapacity(id, 1);
    const first = await open(id);
    const tested = await step(id, first, "start-test");
    const submission = choice(tested.card, first.card.meaning);
    const completed = await round(id, submission);
    assert.equal(completed.phase, "complete");
    const successor = await step(id, completed, "next-group");
    assert.equal(successor.card.wordId, words[1].id);

    const replay = await round(id, submission);
    assert.equal(replay.phase, "replayed-answer");
    assert.equal(replay.result.meaning, first.card.meaning);
    assert.equal(replay.result.correct, true);
    assert.equal(replay.result.dueOn, "2026-12-12");
    assert.equal(replay.state, undefined);
    await round(id, { ...submission, answer: tested.card.options.find(option => option !== submission.answer) }, 409);
    await round("different-student", submission, 409);
    assert.equal((await tasks(id))[0].passedCount, 1);
    assert.deepEqual(await open(id), successor);
  });

  await t.test("移除自主词书中的同一词，正在学习的教师卡仍可继续", async t => {
    t.mock.timers.enable({ apis: ["Date"], now: at });
    const id = "teacher-and-personal-source";
    const { userId } = await owner(id);
    const personalBook = "personal-source";
    await db.book.create({ data: {
      id: personalBook, title: "自主词书", kind: "CUSTOM", ownerId: userId,
      members: { create: { wordId: words[0].id } },
      enabled: { create: { userId } },
    } });
    await publish(id, { wordCount: 1 });
    const group = await open(id);
    assert.equal(group.card.wordId, words[0].id);
    const { DELETE } = await import("../app/api/books/route.ts");
    const response = await as(id, () => DELETE(new Request("http://localhost/api/books?id=" + personalBook, { method: "DELETE" })));
    assert.equal(response.status, 200);
    assert.deepEqual(await open(id), group);
    const tested = await step(id, group, "start-test");
    await round(id, choice(tested.card, group.card.meaning));
    assert.equal((await tasks(id))[0].passedCount, 1);
  });

  await t.test("旧入口保留在途自主题，下一组优先教师词并支持揭晓自评", async t => {
    t.mock.timers.enable({ apis: ["Date"], now: at });
    const id = "legacy-autonomous";
    const { userId } = await owner(id);
    await db.book.create({ data: {
      id: "independent", kind: "SYSTEM", title: "独立词书",
      members: { create: { wordId: words.at(-1).id } },
      enabled: { create: { userId } },
    } });
    await as(id, () => post(settings, { action: "daily-goal", goal: 1 }));
    const original = await learn(id);
    assert.equal(original.card.wordId, words.at(-1).id);

    const self = { id: "self-check-word", spelling: "self-check", meaning: "one available English meaning" };
    await db.word.create({ data: { ...self, meaningEn: self.meaning } });
    await db.teacherBookVersion.create({ data: {
      bookId, version: "with-self-check", bookTitle: "课堂词书",
      words: { create: { position: 1, wordId: self.id } },
    } });
    await publish(id, { version: "with-self-check", wordCount: 1 });
    assert.deepEqual(await open(id), { phase: "legacy", sessionId: original.sessionId });
    assert.deepEqual(await learn(id, { action: "resume-legacy", sessionId: original.sessionId }), original);
    assert.equal((await learn(id, choice(original.card))).finished, true);
    assert.equal((await tasks(id))[0].passedCount, 0);

    const started = await learn(id);
    assert.equal(started.card.wordId, self.id);
    assert.equal(started.card.mode, "self-assessment");
    const selfRef = ref(started.card);
    const assess = { ...selfRef, action: "self-assess", passed: true };
    await learn(id, assess, 409);
    assert.equal((await learn(id, { ...selfRef, action: "reveal" })).meaning, self.meaning);
    assert.equal((await tasks(id))[0].passedCount, 0);
    const saved = await learn(id, assess);
    assert.equal(saved.correct, true);
    assert.equal(saved.firstLearnedAt, at.toISOString());
    assert.equal(saved.todayLearned, 2);
    assert.deepEqual(await learn(id, assess), saved);
    assert.equal((await tasks(id))[0].passedCount, 1);
  });

  await t.test("教师答对和旧复习题答错并发时，以教师通过后的排期为准", async t => {
    t.mock.timers.enable({ apis: ["Date"], now: at });
    const id = "concurrent-review";
    await seedOldProgress(id, words.slice(0, 1));
    await publish(id, { wordCount: 1 });
    const old = await revise(id);
    const assigned = await learn(id);
    const wrong = choice(old.card, miss(old.card));
    const [teacher, reviewResult] = await Promise.all([
      learn(id, choice(assigned.card)),
      revise(id, wrong, [200, 409]),
    ]);
    assert.equal(teacher.dueOn, "2026-12-12");
    assert.equal((await tasks(id))[0].passedCount, 1);
    if (reviewResult.correct === false) assert.deepEqual(await revise(id, wrong), reviewResult);
    else assert.match(reviewResult.message, /失效/);
    assert.equal((await revise(id)).card, null);

    t.mock.timers.setTime(new Date("2026-12-11T16:00:00Z").getTime());
    const next = await revise(id);
    assert.equal(next.card.wordId, words[0].id);
    assert.equal((await revise(id, choice(next.card))).dueOn, "2026-12-14");
  });

  for (const [total, groups] of [[500, 10], [250, 5]]) {
    await t.test(`一天分 ${groups} 组沿用词书快照及同一批次`, async t => {
      t.mock.timers.enable({ apis: ["Date"], now: at });
      const id = "multi-" + total;
      await publish(id, { wordCount: total, plannedDays: 5 });
      await setCapacity(id, 10);
      const quota = groups * 10;
      let state = await open(id);
      for (let group = 0; group < groups; group++) {
        const selected = new Map();
        for (let offset = 0; offset < 10; offset++) {
          const word = words[group * 10 + offset];
          assert.equal(state.card.wordId, word.id);
          selected.set(word.id, word.meaning);
          if (offset < 9) state = await step(id, state, "visit", { itemId: state.nextItemId });
        }
        state = await step(id, state, "start-test");
        while (state.phase === "test") state = await round(id, choice(state.card, selected.get(state.card.wordId)));
        assert.equal(state.phase, "complete");
        assert.equal(state.completed, 10);
        assert.deepEqual((await tasks(id))[0].todayBatch, { total: quota, passed: (group + 1) * 10 });
        state = await step(id, state, "next-group");
      }
      assert.equal(state.phase, "empty");
      assert.deepEqual((await tasks(id))[0].todayBatch, { total: quota, passed: quota });
    });
  }
});
