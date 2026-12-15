import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

test("教师和自主学习使用独立目标及同一每日状态", async t => {
  const directory = await mkdtemp(join(tmpdir(), "daily-learning-"));
  process.env.DATABASE_URL = "file:" + join(directory, "tasks.db").replaceAll("\\", "/");
  process.env.VOCAB_IDENTITY_MODE = "host";
  process.env.VOCAB_LEARNING_TIME_ZONE = "UTC";
  let db;
  t.after(async () => {
    await db?.$disconnect();
    await rm(directory, { recursive: true, force: true });
  });
  execFileSync(process.execPath, ["scripts/migrate.mjs"]);
  ({ db } = await import("../lib/db.ts"));
  const { withHostStudentResolver } = await import("../lib/student-identity.ts");
  const { withHostTeacherTaskAuthorizer } = await import("../lib/host-teacher-tasks.ts");
  const { POST: sync } = await import("../app/api/host/teacher-tasks/route.ts");
  const { requireStudent } = await import("../lib/student-identity.ts");
  const { POST: rounds } = await import("../app/api/learn/rounds/route.ts");
  const { default: HomePage } = await import("../app/page.tsx");
  const { POST: learn } = await import("../app/api/learn/route.ts");
  const { POST: settings } = await import("../app/api/sessions/route.ts");

  const catalog = Array.from({ length: 103 }, (_, i) => ({
    id: "w" + (i + 1), spelling: i < 2 ? "shared spelling" : "word " + (i + 1), meaning: "释义 " + (i + 1),
  }));
  await db.word.createMany({ data: catalog });
  await db.book.create({ data: {
    id: "ordered", kind: "SYSTEM", title: "教师词库",
    teacherVersions: { create: { version: "v1", bookTitle: "教师词库", words: {
      createMany: { data: catalog.map(({ id }, i) => ({ wordId: id, position: i + 1 })) },
    } } },
  } });

  async function post(route, payload) {
    const response = await route(new Request("http://localhost", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload),
    }));
    const result = await response.json();
    assert.equal(response.status, 200, JSON.stringify(result));
    return result;
  }
  const as = (hostStudentId, run) => withHostStudentResolver(async () => ({ hostStudentId }), run);
  const publish = (student, taskId, fields = {}) => withHostTeacherTaskAuthorizer(async () => true, () => post(sync, {
    taskId, studentIds: [student], bookId: "ordered", version: "v1", startPosition: 1, wordCount: 10, plannedDays: 1,
    startDay: "2026-12-11", publishedAt: "2026-12-01T00:00:00Z", ...fields,
  }));
  const open = student => as(student, () => post(learn, { action: "start" }));
  const capacity = (student, count) => as(student, () => post(settings, { action: "capacity", kind: "LEARN", capacity: count }));
  const time = (day, hour = "01:00:00") => new Date(day + "T" + hour + "Z").getTime();
  const at = (context, day, hour) => context.mock.timers.setTime(time(day, hour));
  async function answer(student, card) {
    const { questionId, submissionId } = card;
    return as(student, async () => {
      if (!card.options.length) await post(learn, { action: "reveal", questionId, submissionId });
      return post(learn, card.options.length
        ? { questionId, submissionId, action: "answer", answer: card.meaning }
        : { questionId, submissionId, action: "self-assess", passed: true });
    });
  }
  async function finish(student, group) {
    const seen = [];
    let current = group;
    while (current.card) {
      seen.push(current.card.wordId);
      if ((await answer(student, current.card)).finished) break;
      current = await open(student);
    }
    return seen;
  }


  const round = (student, payload = { action: "resume" }) => as(student, () => post(rounds, payload));
  const home = student => as(student, async () => renderToStaticMarkup(await HomePage()));
  const goal = (student, count) => as(student, () => post(settings, { action: "daily-goal", goal: count }));
  const cursor = ({ sessionId, round, revision }) => ({ sessionId, round, revision });
  const step = (student, state, action, fields) => round(student, { action, ...cursor(state), ...fields });
  async function enable(student, count) {
    const { userId } = await as(student, requireStudent);
    await db.book.create({ data: {
      id: student + "-personal", kind: "SYSTEM", title: "自主词书",
      members: { createMany: { data: catalog.slice(0, count).map(({ id }) => ({ wordId: id })) } },
      enabled: { create: { userId } },
    } });
  }

  async function passRound(student, state) {
    const meanings = new Map([[state.card.wordId, state.card.meaning]]);
    while (state.nextItemId) {
      state = await step(student, state, "visit", { itemId: state.nextItemId });
      meanings.set(state.card.wordId, state.card.meaning);
    }
    state = await step(student, state, "start-test");
    let lastAnswer;
    while (state.phase === "test") {
      const { card } = state;
      const ref = { questionId: card.questionId, submissionId: card.submissionId };
      if (card.mode === "self-assessment") await round(student, { action: "reveal", ...ref });
      lastAnswer = card.mode === "choice" ? { action: "answer", answer: meanings.get(card.wordId), ...ref }
        : { action: "self-assess", passed: true, ...ref };
      state = await round(student, lastAnswer);
    }
    assert.equal(state.phase, "complete");
    return { state, lastAnswer };
  }

  await t.test("宿主没有学习计划时两条普通入口均不开组，主动继续才抽词", async () => {
    const student = "no-plan";
    await enable(student, 2);

    const empty = await round(student);
    assert.equal(empty.phase, "empty");
    assert.equal(empty.dailyPlan.status, "no-plan");
    assert.equal(empty.dailyPlan.canContinueAutonomous, true);

    const legacy = await open(student);
    assert.equal(legacy.sessionId, null);
    assert.equal(legacy.card, null);
    assert.deepEqual(legacy.dailyPlan, empty.dailyPlan);

    const autonomous = await round(student, { action: "continue-autonomous" });
    assert.equal(autonomous.phase, "study");
    assert.equal(autonomous.total, 2);
    assert.ok(autonomous.card);
  });

  await t.test("两种入口都只按教师余量和自主余量补组，重叠词只计教师", async t => {
    t.mock.timers.enable({ apis: ["Date"], now: time("2026-12-11") });
    for (const [student, openGroup] of [["mixed-round", round], ["mixed-legacy", open]]) {
      await enable(student, 18);
      await publish(student, student, { wordCount: 8 });
      await goal(student, 4);
      const state = await openGroup(student);
      assert.equal(state.total, 12);
      assert.equal(state.card.wordId, "w1");
      if (student === "mixed-legacy") {
        const words = await finish(student, state);
        assert.deepEqual(words.slice(0, 8), catalog.slice(0, 8).map(({ id }) => id));
        assert.equal(new Set(words).size, 12);
        assert.match(await home(student), /每日新词目标 <strong>4 \/ 4/);
      }
    }
  });

  await t.test("教师首次学会和自主目标分别计数，词源不足保留未达标", async t => {
    t.mock.timers.enable({ apis: ["Date"], now: time("2026-12-11") });
    const student = "teacher-only";
    await publish(student, student, { wordCount: 5 });
    await goal(student, 5);
    const { state, lastAnswer } = await passRound(student, await round(student));
    assert.equal(state.todayLearned, 5);
    assert.deepEqual(state.dailyPlan, {
      status: "insufficient", autonomousPassed: 0, autonomousGoal: 5, canContinueAutonomous: false,
    });
    const replay = await round(student, lastAnswer);
    assert.equal(replay.phase, "replayed-answer");
    assert.equal(replay.state.dailyPlan.autonomousPassed, 0);
    const html = await home(student);
    assert.match(html, /今日已学 <strong>5<\/strong> 个词/);
    assert.match(html, /每日新词目标 <strong>0 \/ 5<\/strong> 个词/);
    assert.doesNotMatch(html, /今日新词目标已完成/);
    assert.equal((await round(student)).dailyPlan.status, "insufficient");
  });

  await t.test("无计划只按需开自主组，跨天仅补完旧批次后仍可恢复今日完成", async t => {
    t.mock.timers.enable({ apis: ["Date"], now: time("2026-12-11", "15:59:00") });
    const student = "catch-up";
    await enable(student, 12);
    const empty = await round(student);
    assert.equal(empty.phase, "empty");
    assert.equal(empty.dailyPlan.status, "no-plan");
    assert.equal(empty.dailyPlan.canContinueAutonomous, true);
    await publish(student, student, { wordCount: 8 });
    const first = await round(student);
    assert.equal(first.total, 8);
    at(t, "2026-12-11", "16:01:00");
    const { state } = await passRound(student, await round(student));
    assert.deepEqual(state.dailyPlan, {
      status: "complete", autonomousPassed: 0, autonomousGoal: null, canContinueAutonomous: true,
    });
    await home(student);
    assert.deepEqual((await round(student)).dailyPlan, state.dailyPlan);
    const [autonomous, replay] = await Promise.all([
      step(student, state, "continue-autonomous"), step(student, state, "continue-autonomous"),
    ]);
    assert.deepEqual(autonomous, replay);
    assert.equal(autonomous.total, 4);
    const { state: done, lastAnswer } = await passRound(student, autonomous);
    assert.equal(done.dailyPlan.autonomousPassed, 4);
    const lastReplay = await round(student, lastAnswer);
    assert.equal(lastReplay.phase, "replayed-answer");
    assert.equal(lastReplay.state.dailyPlan.autonomousPassed, 4);
  });

  await t.test("在途自主组保留来源，新任务和设置从下一组生效", async t => {
    t.mock.timers.enable({ apis: ["Date"], now: time("2026-12-11") });
    const student = "active-plan";
    await enable(student, 2);
    await goal(student, 2);
    const active = await round(student);
    assert.equal(active.total, 2);
    await capacity(student, 1);
    await goal(student, 3);
    await publish(student, student, { wordCount: 1 });
    const resumed = await round(student);
    assert.deepEqual(resumed.card, active.card);
    assert.equal(resumed.total, 2);
    const { state: autonomous } = await passRound(student, resumed);
    assert.equal(autonomous.dailyPlan.autonomousPassed, 2);
    assert.equal(autonomous.dailyPlan.status, "pending");
    const teacher = await step(student, autonomous, "next-group");
    assert.equal(teacher.total, 1);
    assert.equal(teacher.card.wordId, "w1");
    const { state: done } = await passRound(student, teacher);
    assert.equal(done.dailyPlan.status, "insufficient");
    assert.equal(done.todayLearned, 2);
    assert.equal(done.dailyPlan.autonomousPassed, 2);
    assert.match(await home(student), /每日新词目标 <strong>2 \/ 3/);
  });

  await t.test("当天最后一份任务完成后，答题结果与重新进入都显示完成", async t => {
    t.mock.timers.enable({ apis: ["Date"], now: time("2026-12-11") });
    const student = "finished-plan";
    await publish(student, student, { wordCount: 1 });
    const { state } = await passRound(student, await round(student));
    assert.equal(state.dailyPlan.status, "complete");
    await home(student);
    assert.equal((await round(student)).dailyPlan.status, "complete");
    const empty = await step(student, state, "next-group");
    assert.equal(empty.phase, "empty");
    assert.equal((await round(student)).dailyPlan.status, "complete");
  });
});
