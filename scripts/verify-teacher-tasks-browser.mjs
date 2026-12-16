import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { withBrowser } from "./verification-browser.mjs";
import { browseAndStartRound, passRound } from "./verify-learning-round-browser.mjs";
import { withTestServer } from "./verification-server.mjs";

const start = "2026-12-11T15:59:00Z";
const nextDay = "2026-12-11T16:01:00Z";
const students = ["alice", "bob", "carol", "dan", "mixed-submit", "mixed-retry", "mixed-old-round", "fill", "listening", "dual-fill", "five"];
const jointAnswer = "验收同组错误释义";
const audioFixtureId = randomUUID();
const audioFixture = new URL("../tests/fixtures/assessment-tone.mp3", import.meta.url);
const ids = Object.fromEntries(students.map(name => [name, "acceptance-" + name]));
const tokens = Object.fromEntries([...students, "publisher"].map(name => [name, randomUUID()]));
const task = {
  taskId: "acceptance-shanghai-pair", bookId: "acceptance-book", version: "fixture-v1",
  startPosition: 1, wordCount: 2, plannedDays: 1, startDay: "2026-12-11",
  publishedAt: "2026-12-10T02:00:00Z", studentIds: [ids.alice],
};
const vocabulary = [
  { id: "acceptance-first", spelling: "acceptancefirst", meaning: "验收第一词" },
  { id: "acceptance-second", spelling: "acceptancesecond", meaning: "验收第二词" },
];
const meanings = Object.fromEntries(vocabulary.map(({ spelling, meaning }) => [spelling, meaning]));
const refs = ({ questionId, submissionId }) => ({ questionId, submissionId });
const cursor = ({ sessionId, round, revision }) => ({ sessionId, round, revision });
const who = name => "vocab-acceptance-student=" + tokens[name];

async function replaceInStage(path, edits) {
  let source = await readFile(path, "utf8");
  for (const [before, after] of edits) {
    assert.equal(source.split(before).length, 2, "Fixture hook changed: " + path);
    source = source.replace(before, () => after);
  }
  await writeFile(path, source);
}

async function prepare({ workspace, database }) {
  // This adapter exists only in the temporary loopback copy. The application
  // continues to require the real host resolver and authorizer when deployed.
  const clockFile = join(workspace, "acceptance-clock");
  const audioModule = join(workspace, "lib", "assessment-audio.ts");
  const audioDir = join(workspace, "private-audio");
  if (existsSync(audioModule)) {
    await mkdir(audioDir);
    await copyFile(audioFixture, join(audioDir, audioFixtureId + ".mp3"));
    await replaceInStage(audioModule, [["process.env.VOCAB_ASSESSMENT_AUDIO_DIR", JSON.stringify(audioDir)]]);
  }
  const grader = join(workspace, "lib", "assessment-grading.ts");
  if (existsSync(grader)) {
    const entry = "export async function gradeChinese(input: ChineseGradeInput): Promise<ChineseGradeResult> {";
    await replaceInStage(grader, [[entry, 'import { existsSync } from "node:fs";\n' + entry + '\n'
      + '  if (input.studentAnswerZh === "验收手填释义") return existsSync('
      + JSON.stringify(join(workspace, "acceptance-grading-ready"))
      + ') ? { kind: "graded", correct: true } : { kind: "call-failure" };']]);
  }
  await writeFile(clockFile, start);
  await writeFile(join(workspace, "lib", "acceptance-clock.ts"),
    'import { readFileSync } from "node:fs";\nexport const acceptanceNow = () => new Date(readFileSync('
    + JSON.stringify(clockFile) + ', "utf8"));\n');
  await replaceInStage(join(workspace, "lib", "student-identity.ts"), [
    ['import { notFound } from "next/navigation";', 'import { notFound } from "next/navigation";\nimport { cookies } from "next/headers";'],
    ["  const identity = await hostStudentResolvers.getStore()?.(request);",
      "  const token = (await cookies()).get(\"vocab-acceptance-student\")?.value;\n"
      + "  const fixtureId = token && new Map(" + JSON.stringify(students.map(name => [tokens[name], ids[name]])) + ").get(token);\n"
      + "  const identity = fixtureId ? { hostStudentId: fixtureId } : await hostStudentResolvers.getStore()?.(request);"],
  ]);
  // Keep the mixed fixtures in teacher-first order in the staged acceptance server.
  await replaceInStage(join(workspace, "lib", "learn-rounds.ts"), [[
    "  const legacyWords = order.filter(entry => !entry.methods)",
    "  if (order.some(entry => entry.methods) && order.some(entry => !entry.assessment)) {\n"
      + "    order.sort((a, b) => Number(!!b.assessment) - Number(!!a.assessment));\n"
      + "  }\n"
      + "  const legacyWords = order.filter(entry => !entry.methods)",
  ], [
    "candidateOrder: assessmentCandidates(methods)",
    'candidateOrder: assessmentCandidates(methods, methods.length > 1 && methods.includes("audio-to-english-chinese-fill")'
      + " ? () => 0.99 : Math.random)",
  ]]);
  await replaceInStage(join(workspace, "lib", "host-teacher-tasks.ts"), [
    ["  return (await hostAuthorizers.getStore()?.(request)) === true;",
      "  return request.headers.get(\"authorization\") === " + JSON.stringify("Bearer " + tokens.publisher) + ";"],
  ]);
  for (const [file, path, before, after] of [
    ["lib/sessions.ts", "./acceptance-clock", "return work(tx, new Date());", "return work(tx, acceptanceNow());"],
    ["app/page.tsx", "../lib/acceptance-clock", "const now = new Date();", "const now = acceptanceNow();"],
    ["app/teacher-tasks/page.tsx", "../../lib/acceptance-clock", "const now = new Date();", "const now = acceptanceNow();"],
  ]) {
    const filenames = join(workspace, ...file.split("/"));
    await replaceInStage(filenames, [[before, after]]);
    const code = await readFile(filenames, "utf8");
    await writeFile(filenames, 'import { acceptanceNow } from ' + JSON.stringify(path) + ';\n' + code.replace(/^\uFEFF/, ""));
  }

  const db = new DatabaseSync(database);
  try {
    db.prepare('INSERT INTO "Book" ("id", "title", "kind") VALUES (?, ?, ?)').run(task.bookId, "验收词书", "SYSTEM");
    db.prepare('INSERT INTO "TeacherBookVersion" VALUES (?, ?, ?)').run(task.bookId, task.version, "验收词书");
    for (const [index, word] of vocabulary.entries()) {
      db.prepare('INSERT INTO "Word" ("id", "spelling", "meaning", "meaningZh") VALUES (?, ?, ?, ?)')
        .run(word.id, word.spelling, word.meaning, word.meaning);
      db.prepare('INSERT INTO "BookWord" VALUES (?, ?)').run(task.bookId, word.id);
      const options = [vocabulary[1 - index].meaning, word.meaning];
      db.prepare(`INSERT INTO "TeacherBookVersionWord" ("bookId", "version", "position", "wordId", "choiceOptions", "choiceAnswer")
        VALUES (?, ?, ?, ?, ?, ?)`).run(task.bookId, task.version, index + 1, word.id, JSON.stringify(options), word.meaning);
    }
    if (existsSync(audioModule)) {
      db.prepare('INSERT INTO "AssessmentAudioAsset" ("id", "wordId") VALUES (?, ?)').run(audioFixtureId, vocabulary[0].id);
    }
  } finally {
    db.close();
  }
}

function transport(origin, basePath = "") {
  async function request(path, { student, body, publisher = false, status = 200 } = {}) {
    const response = await fetch(origin + basePath + path, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...(student ? { cookie: who(student) } : {}),
        ...(publisher ? { authorization: "Bearer " + tokens.publisher } : {}),
      },
      body: JSON.stringify(body), signal: AbortSignal.timeout(20_000),
    });
    const text = await response.text();
    assert.equal(response.status, status, path + ": " + text.slice(0, 350));
    return path.startsWith("/api/") ? JSON.parse(text) : text.replace(/<!--.*?-->/gs, "");
  }
  return {
    request,
    page: (path, student = "alice") => request(path, { student }),
    post: (path, body, student = "alice", status) => request(path, { student, body, status }),
    sync: (body = task, status) => request("/api/host/teacher-tasks", { publisher: true, body, status }),
  };
}

async function verifyLostAnswerResponse({ workspace, database }, browser, { page, post, sync, round, switchStudent }) {
  browser.setScenario("首题已保存但浏览器丢失响应");
  await writeFile(join(workspace, "acceptance-clock"), start);
  await sync({ ...task, taskId: "acceptance-lost-response", studentIds: [ids.bob] });
  await post("/api/sessions", { action: "capacity", kind: "LEARN", capacity: 2 }, "bob");
  await switchStudent("bob");
  await browser.navigate("/learn");
  const readRound = () => round(undefined, "bob");
  await browseAndStartRound(browser, readRound);
  const first = await readRound();
  assert.equal(first.roundTotal, 2);
  const { card } = first;
  const answerLabel = card.mode === "choice" ? meanings[card.spelling] : "想起来了";
  if (card.mode === "self-assessment") {
    await browser.click("揭晓释义");
    await browser.visible(meanings[card.spelling]);
  }

  const lostResponse = "验收：答题响应丢失";
  await browser.evaluate(({ questionId, submissionId }, message) => {
    const send = window.fetch;
    window.fetch = async (input, init) => {
      const response = await send(input, init);
      if (typeof input !== "string" || new URL(input, location.href).pathname !== "/api/learn/rounds"
        || init?.method !== "POST") return response;
      const body = JSON.parse(init.body);
      if (body.questionId !== questionId || body.submissionId !== submissionId
        || !["answer", "self-assess"].includes(body.action)) return response;
      if (!response.ok) return response;
      await response.json();
      window.fetch = send;
      throw new TypeError(message);
    };
  }, refs(card), lostResponse);
  await browser.click(answerLabel);
  await browser.visible(lostResponse);
  await browser.visible("测试 1 / 2");
  assert.equal(await browser.evaluate(() => document.querySelector(".study-spelling")?.textContent), card.spelling);

  const second = await readRound();
  assert.equal(second.phase, "test");
  assert.equal(second.position, 2);
  assert.notEqual(second.card.questionId, card.questionId);
  assert.match(await page("/teacher-tasks", "bob"), /1 \/ 2 词，剩余 1 词/);
  const db = new DatabaseSync(database, { readOnly: true });
  try {
    const schedule = db.prepare(`
      SELECT "dueOn", "stage", "pendingRetest" FROM "WordProgress"
      WHERE "wordId" = ? AND "userId" = (SELECT "id" FROM "User" WHERE "hostStudentId" = ?)
    `);
    const beforeRetry = schedule.get(card.wordId, ids.bob);
    assert.equal(beforeRetry?.dueOn, "2026-12-12");
    await browser.click(answerLabel);
    await browser.visible("测试 2 / 2");
    await browser.visible("第 1 题：通过");
    assert.equal(await browser.evaluate(() => document.querySelector(".study-spelling")?.textContent), second.card.spelling);
    assert.equal(await browser.evaluate(() => document.querySelector("[role=alert]")?.textContent ?? null), null);
    assert.deepEqual(await readRound(), second);
    assert.match(await page("/teacher-tasks", "bob"), /1 \/ 2 词，剩余 1 词/);
    assert.deepEqual(schedule.get(card.wordId, ids.bob), beforeRetry);
  } finally {
    db.close();
  }
  browser.setScenario("另一标签页完成并离开旧组后，重新提交旧题可恢复进度");
  const secondCard = second.card;
  if (secondCard.mode === "self-assessment") {
    await browser.click("揭晓释义");
    await browser.visible(meanings[secondCard.spelling]);
  }
  const otherTabAnswer = secondCard.mode === "choice"
    ? { action: "answer", ...refs(secondCard), answer: meanings[secondCard.spelling] }
    : { action: "self-assess", ...refs(secondCard), passed: true };
  const completed = await round(otherTabAnswer, "bob");
  assert.equal(completed.phase, "complete");
  await round({ action: "next-group", ...cursor(completed) }, "bob");
  await browser.click(secondCard.mode === "choice" ? meanings[secondCard.spelling] : "想起来了");
  await browser.visible("今日学习完成");
  assert.equal(await browser.evaluate(() => /第 \d+ 题：/.test(document.body.innerText)), false);
  console.log("答题响应丢失恢复通过：重提第一题恢复到第二题，教师任务进度与复习排期各结算一次。");
}

async function verifyConfiguredOverlap({ workspace, database }, browser, { page, sync, round, switchStudent }) {
  browser.setScenario("同一词的两项考核按任务和词分别结算");
  await writeFile(join(workspace, "acceptance-clock"), start);
  const word = vocabulary[0];
  for (const [suffix, method] of [["a", "choice"], ["b", "self-assessment"]]) {
    const taskId = "acceptance-config-" + suffix;
    assert.deepEqual(await sync({
      ...task, taskId, studentIds: [ids.carol], wordCount: 1, assessmentMethods: [method],
    }), { taskId });
  }
  await switchStudent("carol");
  await browser.navigate("/teacher-tasks");
  await browser.visible("今日计划 1 词，尚未开始");
  await browser.navigate("/learn");
  const readRound = () => round(undefined, "carol");
  await browseAndStartRound(browser, readRound, card => assert.equal(card.wordId, word.id));
  let firstAnswer;
  for (let position = 1; position <= 2; position++) {
    const state = await readRound();
    assert.equal(state.card.wordId, word.id);
    assert.equal(state.position, position);
    assert.equal(state.roundTotal, 2);
    await browser.visible(`测试 ${position} / 2`);
    const passed = state.card.mode === "choice";
    if (position === 1) {
      firstAnswer = passed ? { action: "answer", answer: word.meaning, ...refs(state.card) }
        : { action: "self-assess", passed: false, ...refs(state.card) };
      // Keep the real submission and emulate the next card being unavailable to this browser.
      await browser.evaluate(questionId => {
        const send = window.fetch;
        window.fetch = async (input, init) => {
          const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
          if (body?.action === "resume") {
            window.fetch = send;
            return Response.json({ message: "验收：暂时无法读取进度" }, { status: 503 });
          }
          const response = await send(input, init);
          if (body?.questionId !== questionId || !["answer", "self-assess"].includes(body.action) || !response.ok) return response;
          const { card, ...state } = await response.json();
          return Response.json({ ...state, phase: "question-unavailable", roundQuestionId: "browser-fixture", canRetry: false });
        };
      }, state.card.questionId);
    }
    if (!passed) await browser.click("揭晓释义");
    await browser.click(passed ? word.meaning : "没想起来");
    const feedback = `第 ${position} 题：${passed ? "通过" : "未通过"}`;
    await browser.visible(feedback);
    if (position === 1) {
      await browser.visible("暂时无法出题，请稍后继续");
      await browser.click("稍后继续");
      await browser.visible("验收：暂时无法读取进度");
      await browser.visible(feedback);
      await browser.click("重新读取进度");
      await browser.visible(passed ? "揭晓释义" : word.meaning);
      await browser.visible(feedback);
    }
  }
  await browser.visible("错词汇总");
  assert.equal((await readRound()).completed, 0);
  const partial = await page("/teacher-tasks", "carol");
  assert.match(partial, /1 \/ 1 词，剩余 0 词/);
  assert.match(partial, /0 \/ 1 词，剩余 1 词/);
  assert.match(await page("/", "carol"), /今日已学 <strong>0<\/strong>/);
  await browser.click("继续学习");
  await browser.visible("学习 1 / 1");
  assert.equal(await browser.evaluate(() => /第 \d+ 题：/.test(document.body.innerText)), false);
  const previousReplay = await round(firstAnswer, "carol");
  assert.equal(previousReplay.phase, "replayed-answer");
  assert.equal(previousReplay.answerFeedback.round, 1);
  assert.equal(previousReplay.state.round, 2);
  await browser.evaluate(replay => {
    const send = window.fetch;
    window.fetch = async (input, init) => {
      const response = await send(input, init);
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
      if (body?.action !== "start-test" || !response.ok) return response;
      window.fetch = send;
      return Response.json({ ...replay, state: await response.json() });
    };
  }, previousReplay);
  await browseAndStartRound(browser, readRound);
  assert.equal(await browser.evaluate(() => /第 \d+ 题：/.test(document.body.innerText)), false);
  const remaining = await readRound();
  assert.equal(remaining.roundTotal, 1);
  assert.equal(remaining.card.mode, "self-assessment");
  await passRound(browser, readRound, meanings);
  assert.equal((await readRound()).completed, 1);
  assert.equal((await page("/teacher-tasks", "carol")).match(/1 \/ 1 词，剩余 0 词/g)?.length, 2);
  assert.match(await page("/", "carol"), /今日已学 <strong>1<\/strong>/);
  const db = new DatabaseSync(database, { readOnly: true });
  try {
    assert.equal(db.prepare(`
      SELECT "dueOn" FROM "WordProgress"
      WHERE "wordId" = ? AND "userId" = (SELECT "id" FROM "User" WHERE "hostStudentId" = ?)
    `).get(word.id, ids.carol)?.dueOn, "2026-12-12");
  } finally {
    db.close();
  }
  console.log("已通过重叠教师任务验收，包含独立计分、错题续做、今日已学与复习排期。");
}

async function verifyMixedAnswerFeedback({ workspace }, browser, { page, post, sync, round, switchStudent }) {
  await writeFile(join(workspace, "acceptance-clock"), start);
  const feedbackVisible = () => browser.evaluate(() => document.body.innerText.includes("第 1 题：通过"));
  const failures = [];
  for (const student of ["mixed-submit", "mixed-retry", "mixed-old-round"]) {
    browser.setScenario(student === "mixed-old-round" ? "旧轮自主题重放保留当前判定"
      : student === "mixed-retry" ? "当前自主题响应丢失后重放清除判定" : "当前自主题提交清除判定");
    await sync({ ...task, taskId: ids[student], studentIds: [ids[student]], wordCount: 1, assessmentMethods: ["self-assessment"] });
    await post("/api/books", { action: "set-enabled", bookId: task.bookId, enabled: true }, student);
    await post("/api/sessions", { action: "daily-goal", goal: 1 }, student);
    await switchStudent(student);
    await browser.navigate("/learn");
    const readRound = () => round(undefined, student);
    const olderRound = student === "mixed-old-round";
    const answerFor = (card, passed) => card.mode === "choice"
      ? { action: "answer", ...refs(card), answer: passed ? meanings[card.spelling]
        : card.options.find(option => option !== meanings[card.spelling]) }
      : { action: "self-assess", ...refs(card), passed };
    const answerLabel = answer => answer.action === "answer" ? answer.answer : answer.passed ? "想起来了" : "没想起来";

    async function showAutonomous(passed) {
      await browseAndStartRound(browser, readRound);
      const teacher = await readRound();
      assert.equal(teacher.card.wordId, vocabulary[0].id);
      assert.equal(teacher.roundTotal, 2);
      await browser.click("揭晓释义");
      await browser.click(passed ? "想起来了" : "没想起来");
      await browser.visible(passed ? "第 1 题：通过" : "第 1 题：未通过");
      await browser.visible("测试 2 / 2");
      const autonomous = await readRound();
      assert.equal(autonomous.card.wordId, vocabulary[1].id);
      if (autonomous.card.mode === "self-assessment") {
        await browser.click("揭晓释义");
        await browser.visible(vocabulary[1].meaning);
      }
      return autonomous;
    }

    let previousAnswer;
    if (olderRound) {
      const previous = await showAutonomous(false);
      previousAnswer = answerFor(previous.card, false);
      await browser.click(answerLabel(previousAnswer));
      await browser.visible("错词汇总");
      await browser.click("继续学习");
      await browser.visible("第 2 轮");
    }
    const active = await showAutonomous(true);
    const answer = answerFor(active.card, true);
    const expectedOrigin = { ...refs(active.card), sessionId: active.sessionId, round: active.round };
    const lost = student === "mixed-retry";
    if (olderRound || lost) {
      await browser.evaluate((questionId, previousAnswer) => {
        const send = window.fetch;
        window.fetch = async (input, init) => {
          const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
          if (!["answer", "self-assess"].includes(body?.action) || body.questionId !== questionId) return send(input, init);
          window.fetch = send;
          const response = await send(input, previousAnswer ? { ...init, body: JSON.stringify(previousAnswer) } : init);
          if (response.ok && !previousAnswer) {
            await response.json();
            throw new TypeError("验收：自主题响应丢失");
          }
          window.acceptancePreviousAnswer = await response.clone().json();
          return response;
        };
      }, active.card.questionId, previousAnswer ?? null);
    }
    await browser.click(answerLabel(answer));
    if (olderRound) {
      const replay = await browser.until("旧轮重放处理完成", () => browser.evaluate(() =>
        document.querySelector(".study-sheet")?.getAttribute("aria-busy") === "false" && window.acceptancePreviousAnswer));
      assert.equal(await feedbackVisible(), true);
      assert.equal(replay.phase, "replayed-answer");
      assert.equal(replay.answerFeedback, undefined);
      assert.equal(replay.state.round, 2);
      assert.deepEqual(refs(replay.state.card), refs(active.card));
      assert.deepEqual(replay.answeredQuestion, { ...refs(previousAnswer), sessionId: active.sessionId, round: 1 });
      continue;
    }
    if (lost) {
      await browser.visible("验收：自主题响应丢失");
      assert.equal(await feedbackVisible(), true);
      assert.equal((await readRound()).dailyPlan.autonomousPassed, 1);
      assert.match(await page("/teacher-tasks", student), /1 \/ 1 词，剩余 0 词/);
      await browser.click(answerLabel(answer));
    }
    await browser.visible("本组完成");
    if (await feedbackVisible()) failures.push(student + " 仍显示上一道教师题的判定");
    const completed = await readRound();
    assert.equal(completed.completed, 2);
    assert.equal(completed.todayLearned, 2);
    assert.equal(completed.dailyPlan.autonomousPassed, 1);
    assert.match(await page("/teacher-tasks", student), /1 \/ 1 词，剩余 0 词/);
    const replay = await round(answer, student);
    assert.equal(replay.phase, "replayed-answer");
    assert.equal(replay.answerFeedback, undefined);
    assert.deepEqual(replay.answeredQuestion, expectedOrigin);
    assert.deepEqual(await readRound(), completed);
  }
  assert.deepEqual(failures, []);
  console.log("混合组反馈验收通过：正常提交和当前题重放清除旧判定，旧轮重放保留当前教师判定。");
}

async function verifyQuestionRecoveryReload(browser, { sync, switchStudent }) {
  browser.setScenario("暂停写入失败后整页刷新，定向重读原考核项");
  await sync({ ...task, taskId: "acceptance-recovery-reload", studentIds: [ids.dan], wordCount: 1,
    assessmentMethods: ["self-assessment"] });
  await switchStudent("dan");
  const { identifier } = await browser.command("Page.addScriptToEvaluateOnNewDocument", { source: `(${() => {
    const send = window.fetch;
    window.fetch = async (input, init) => {
      if (typeof input !== "string" || new URL(input, location.href).pathname !== "/api/learn/rounds") return send(input, init);
      const body = JSON.parse(init.body);
      const pending = JSON.parse(sessionStorage.getItem("fixture-pending") ?? "null");
      if (pending) {
        const requests = JSON.parse(sessionStorage.getItem("fixture-recovery-requests") ?? "[]");
        requests.push(body);
        sessionStorage.setItem("fixture-recovery-requests", JSON.stringify(requests));
        if (requests.length === 1) {
          const { status, code, message } = JSON.parse(sessionStorage.getItem("fixture-recovery-failure"));
          if (!status) throw new TypeError(message);
          return Response.json({ message, code }, { status });
        }
        if (body.action === "resume") return send(input, init);
        const { questionRecovery, ...state } = pending;
        return Response.json({ ...state, canRetry: true });
      }
      const response = await send(input, init);
      if (body.action !== "start-test" || !response.ok) return response;
      const { card, ...state } = await response.json();
      const { sessionId, round, revision } = state;
      const roundQuestionId = "fixture-pending-round-question";
      const questionRecovery = { sessionId, round, revision, roundQuestionId, candidateIndex: 0,
        questionPause: null, retryState: "unused" };
      const blocked = { ...state, phase: "question-unavailable", roundQuestionId, canRetry: false, questionRecovery };
      sessionStorage.setItem("fixture-pending", JSON.stringify(blocked));
      return Response.json(blocked);
    };
  }})()` });
  try {
    await browser.navigate("/learn");
    await browser.visible("学习 1 / 1");
    await browser.click("开始测试");
    await browser.visible("重新读取进度");
    const snapshot = await browser.evaluate(() => JSON.parse(sessionStorage.getItem("fixture-pending")).questionRecovery);
    const recoveryKey = "vocabulary:question-recovery:/api/learn/rounds";
    const expected = { action: "recover-question", ...snapshot };
    const readSnapshot = () => browser.evaluate(key => JSON.parse(sessionStorage.getItem(key)), recoveryKey);
    const readRequests = () => browser.evaluate(() => JSON.parse(sessionStorage.getItem("fixture-recovery-requests")));
    const reload = async () => {
      const timeOrigin = await browser.evaluate(() => performance.timeOrigin);
      await browser.command("Page.reload");
      await browser.until("整页刷新", () => browser.evaluate(previous => performance.timeOrigin !== previous, timeOrigin));
    };
    const failures = [];
    for (const fixture of [
      { status: 401, message: "验收：身份校验失败", terminal: true },
      { status: 409, code: "question-recovery-expired", message: "验收：恢复上下文失效", terminal: true },
      { status: 409, message: "验收：读取进度冲突", terminal: false },
      { status: 503, message: "验收：数据库暂不可读写", terminal: false },
      { message: "验收：读取进度断线", terminal: false },
    ]) {
      browser.setScenario(fixture.message);
      await browser.evaluate((key, snapshot, fixture) => {
        sessionStorage.setItem(key, JSON.stringify(snapshot));
        sessionStorage.setItem("fixture-recovery-requests", "[]");
        sessionStorage.setItem("fixture-recovery-failure", JSON.stringify(fixture));
      }, recoveryKey, snapshot, fixture);
      await reload();
      await browser.visible(fixture.message);
      const saved = await readSnapshot();
      await browser.click("重新读取进度");
      await browser.visible("测试 1 / 1");
      const requests = await readRequests();
      assert.deepEqual(requests[0], expected);
      if (fixture.terminal) {
        if (saved !== null || requests[1]?.action !== "resume") failures.push(fixture.message);
        await reload();
        await browser.visible("测试 1 / 1");
        assert.deepEqual(await readRequests(), [...requests, { action: "resume" }]);
      } else {
        assert.deepEqual(saved, snapshot);
        assert.deepEqual(requests, [expected, expected]);
        assert.equal(await browser.buttonPresent("重试"), true);
      }
      assert.equal(await readSnapshot(), null);
    }
    assert.deepEqual(failures, []);
  } finally {
    await browser.command("Page.removeScriptToEvaluateOnNewDocument", { identifier });
  }
  console.log("整页刷新恢复通过：身份拒绝和失效快照转为普通重读，冲突和暂时失败保留原考核游标及手动重试。");
}

async function verifyChineseFill(browser, { workspace, sync, round, switchStudent }, student = "fill") {
  const dual = student === "dual-fill";
  const mode = dual ? "audio-to-english-chinese-fill" : "english-to-chinese-fill";
  browser.setScenario(dual ? "音译英中判分失败后刷新并恢复双栏" : "填空判分失败后刷新并重试原答案");
  await sync({ ...task, taskId: ids[student], studentIds: [ids[student]], wordCount: 1,
    assessmentMethods: [mode] });
  await switchStudent(student);
  await browser.navigate("/learn");
  const readRound = () => round(undefined, student);
  await browseAndStartRound(browser, readRound);
  const { card } = await readRound();
  assert.equal(card.mode, mode);
  const answerEn = " " + vocabulary[0].spelling + " ";
  if (dual) {
    assert.equal(await browser.buttonPresent("播放音频"), true);
    assert.doesNotMatch(JSON.stringify(card), /acceptancefirst|验收第一词/);
    await browser.visible("英文拼写");
    await browser.fill("answerEn", answerEn);
  }
  const answer = "验收手填释义";
  await browser.fill("answerZh", answer);
  await browser.click("提交答案");
  await browser.visible("暂时无法判分，请重试");
  await browser.navigate("/learn");
  await browser.visible("暂时无法判分，请重试");
  assert.equal(await browser.evaluate(() => document.querySelector("input[name=answerZh]")?.value), answer);
  if (dual) {
    assert.equal(await browser.evaluate(() => document.querySelector("input[name=answerEn]")?.value), answerEn);
  }
  assert.deepEqual(refs((await readRound()).card), refs(card));
  await writeFile(join(workspace, "acceptance-grading-ready"), "");
  await browser.click("重试判分");
  await browser.visible("本组完成");
  await browser.visible("第 1 题：通过");
  assert.equal((await readRound()).completed, 1);
  await rm(join(workspace, "acceptance-grading-ready"));
}

async function clickAudio(browser, label) {
  // Audio playback requires an actual user gesture in Chromium.
  const button = await browser.until("音频按钮可交互", () => browser.evaluate(text => {
    const target = [...document.querySelectorAll("button")].find(node => node.textContent === text && !node.disabled);
    if (!target) return null;
    target.scrollIntoView({ block: "center" });
    const { x, y, width, height } = target.getBoundingClientRect();
    return { x: x + width / 2, y: y + height / 2 };
  }, label));
  await browser.command("Input.dispatchMouseEvent", { type: "mousePressed", ...button, button: "left", clickCount: 1 });
  await browser.command("Input.dispatchMouseEvent", { type: "mouseReleased", ...button, button: "left", clickCount: 1 });
}

async function verifyAudioFill({ origin, workspace, basePath }, browser) {
  browser.setScenario("音译中可重播，永久缺素材时自动续题 " + (basePath || "/"));
  const { sync, post } = transport(origin, basePath);
  await sync({ ...task, taskId: "acceptance-listening", studentIds: [ids.listening], wordCount: 1,
    assessmentMethods: ["audio-to-chinese-fill"] });
  const cookie = await browser.command("Network.setCookie", {
    name: "vocab-acceptance-student", value: tokens.listening, url: origin, httpOnly: true,
  });
  assert.equal(cookie.success, true);
  await browser.navigate(basePath + "/learn");
  const reread = () => post("/api/learn/rounds", { action: "resume" }, "listening");
  const failNextPlayback = () => browser.evaluate(() => {
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      HTMLMediaElement.prototype.play = play;
      return Promise.reject(new Error("fixture playback failure"));
    };
  });
  await failNextPlayback();
  await browser.click("播放音频");
  await browser.visible("暂时无法播放，请重播");
  await browseAndStartRound(browser, reread);
  const original = await reread();
  const { card } = original;
  assert.equal(card.mode, "audio-to-chinese-fill");
  assert.ok(card.audioUrl.startsWith(basePath + "/api/learn/rounds/audio/question/"));
  assert.doesNotMatch(JSON.stringify(await browser.evaluate(() => ({
    text: document.body.innerText, media: document.querySelector("audio")?.outerHTML,
  }))), /acceptancefirst|验收第一词/);
  await failNextPlayback();
  await browser.click("播放音频");
  await browser.visible("暂时无法播放，请重播");
  assert.deepEqual((await reread()).card, card);
  await clickAudio(browser, "重播音频");
  await browser.until("测试 MP3 播放", () => browser.evaluate(() => {
    const audio = document.querySelector("audio");
    return audio?.currentTime > 0 || audio?.ended;
  }));
  if (basePath) {
    await browser.fill("answerZh", vocabulary[0].meaning);
    await browser.click("提交答案");
  } else {
    await rm(join(workspace, "private-audio", audioFixtureId + ".mp3"));
    await failNextPlayback();
    await browser.click("重播音频");
    await browser.visible("揭晓释义");
    const replacement = await reread();
    assert.equal(replacement.position, original.position);
    assert.equal(replacement.card.mode, "self-assessment");
    assert.notEqual(replacement.card.questionId, card.questionId);
    await browser.click("揭晓释义");
    await browser.click("想起来了");
  }
  await browser.visible("本组完成");
  assert.equal((await reread()).completed, 1);
  console.log("音译中浏览器验收通过 " + (basePath || "/"));
}

async function verifyFiveMethods({ workspace }, browser, { page, post, sync, round, switchStudent }) {
  browser.setScenario("同组五题型、两类故障和跨轮结算");
  const student = "five";
  const teacher = vocabulary[0];
  const autonomous = vocabulary[1];
  const configured = [
    ["choice"], ["self-assessment"], ["english-to-chinese-fill"],
    ["audio-to-chinese-fill"], ["audio-to-english-chinese-fill", "self-assessment"],
  ];
  const asset = join(workspace, "private-audio", audioFixtureId + ".mp3");
  await writeFile(join(workspace, "acceptance-clock"), start);
  for (const assessmentMethods of configured) {
    const taskId = "acceptance-five-" + assessmentMethods[0];
    assert.deepEqual(await sync({ ...task, taskId, studentIds: [ids[student]], wordCount: 1, assessmentMethods }), { taskId });
  }
  await post("/api/books", { action: "set-enabled", bookId: task.bookId, enabled: true }, student);
  await post("/api/sessions", { action: "daily-goal", goal: 1 }, student);
  await post("/api/sessions", { action: "capacity", kind: "LEARN", capacity: 2 }, student);
  await switchStudent(student);
  await browser.navigate("/learn");
  const readRound = () => round(undefined, student);
  const visited = [];
  await browseAndStartRound(browser, readRound, card => visited.push(card.wordId));
  assert.deepEqual(visited, [teacher.id, autonomous.id]);

  const initialMethods = [];
  for (let position = 1; position <= 6; position++) {
    await browser.visible(`测试 ${position} / 6`);
    const { card, roundTotal } = await readRound();
    assert.equal(roundTotal, 6);
    if (card.wordId === autonomous.id) {
      if (card.mode === "self-assessment") await browser.click("揭晓释义");
      await browser.click(card.mode === "choice" ? autonomous.meaning : "想起来了");
      continue;
    }
    initialMethods.push(card.mode);
    if (card.mode === "choice") {
      await browser.navigate("/learn");
      await browser.visible(autonomous.meaning);
      assert.deepEqual((await readRound()).card, card);
      await browser.click(autonomous.meaning);
    } else if (card.mode === "self-assessment") {
      await browser.click("揭晓释义");
      await browser.click("想起来了");
    } else if (card.mode === "english-to-chinese-fill") {
      await browser.fill("answerZh", jointAnswer);
      await browser.click("提交答案");
      await browser.visible("暂时无法判分，请重试");
      await browser.navigate("/learn");
      await browser.visible(`测试 ${position} / 6`);
      assert.deepEqual(refs((await readRound()).card), refs(card));
      await browser.until("联合场景刷新后恢复原答案", () => browser.evaluate(
        value => document.querySelector("input[name=answerZh]")?.value === value, jointAnswer));
      await browser.click("重试判分");
    } else {
      assert.deepEqual(Object.keys(card).sort(), ["audioUrl", "mode", "questionId", "submissionId"]);
      assert.doesNotMatch(await browser.evaluate(() => document.body.innerText), /acceptancefirst|验收第一词/);
      if (card.mode === "audio-to-english-chinese-fill") {
        await clickAudio(browser, "播放音频");
        await browser.until("联合场景 MP3 播放", () => browser.evaluate(() => document.querySelector("audio")?.currentTime > 0));
        await browser.fill("answerEn", teacher.spelling);
        await browser.fill("answerZh", teacher.meaning);
        await browser.click("提交答案");
      } else {
        assert.equal(card.mode, "audio-to-chinese-fill");
        await rm(asset);
        try {
          await clickAudio(browser, "播放音频");
          await browser.visible("揭晓释义");
          const replacement = await readRound();
          assert.equal(replacement.position, position);
          assert.equal(replacement.card.mode, "self-assessment");
          assert.notEqual(replacement.card.questionId, card.questionId);
        } finally {
          await copyFile(audioFixture, asset);
        }
        await browser.click("揭晓释义");
        await browser.click("想起来了");
      }
    }
  }
  assert.deepEqual(initialMethods.sort(), configured.map(([mode]) => mode).sort());
  await browser.visible("错词汇总");
  const mistakes = await readRound();
  assert.deepEqual(mistakes.mistakes.map(word => word.wordId), [teacher.id]);
  assert.equal(mistakes.completed, 1);
  const partial = await page("/teacher-tasks", student);
  assert.equal((partial.match(/1 \/ 1 词，剩余 0 词/g) ?? []).length, 3);
  assert.equal((partial.match(/0 \/ 1 词，剩余 1 词/g) ?? []).length, 2);
  assert.match(await page("/", student), /今日已学 <strong>1<\/strong>/);

  await browser.click("继续学习");
  await browser.visible("学习 1 / 1");
  await browseAndStartRound(browser, readRound, card => assert.equal(card.wordId, teacher.id));
  const remaining = [];
  let lastAnswer;
  for (let position = 1; position <= 2; position++) {
    await browser.visible(`测试 ${position} / 2`);
    const { card, round: number, roundTotal } = await readRound();
    assert.equal(number, 2);
    assert.equal(roundTotal, 2);
    remaining.push(card.mode);
    if (card.mode === "choice") {
      lastAnswer = { action: "answer", ...refs(card), answer: teacher.meaning };
      await browser.click(teacher.meaning);
    } else {
      assert.equal(card.mode, "english-to-chinese-fill");
      lastAnswer = { action: "fill-answer", ...refs(card), answerZh: teacher.meaning };
      await browser.fill("answerZh", teacher.meaning);
      await browser.click("提交答案");
    }
  }
  assert.deepEqual(remaining.sort(), ["choice", "english-to-chinese-fill"]);
  await browser.visible("本组完成");
  assert.equal((await readRound()).completed, 2);
  assert.equal(((await page("/teacher-tasks", student)).match(/1 \/ 1 词，剩余 0 词/g) ?? []).length, 5);
  assert.match(await page("/", student), /今日已学 <strong>2<\/strong>/);
  const replay = await round(lastAnswer, student);
  assert.equal(replay.phase, "replayed-answer");
  assert.equal(replay.result.firstLearnedAt, "2026-12-11T15:59:00.000Z");
  assert.equal(replay.result.dueOn, "2026-12-12");
  if (process.env.VOCAB_FIVE_ASSESSMENT_EVIDENCE) {
    const { data } = await browser.command("Page.captureScreenshot", { format: "png" });
    await writeFile(process.env.VOCAB_FIVE_ASSESSMENT_EVIDENCE, Buffer.from(data, "base64"));
  }
  console.log("同组五题型验收通过，含音频自动换题、判分恢复、错词去重和次轮结算。");
}

async function verifyFlow({ origin, workspace, database }, browser) {
  const { request, page, post, sync } = transport(origin);
  const round = (body = { action: "resume" }, student, status) => post("/api/learn/rounds", body, student, status);
  const review = (body = { action: "start" }, status) => post("/api/review", body, "alice", status);
  const switchStudent = async name => {
    const result = await browser.command("Network.setCookie", {
      name: "vocab-acceptance-student", value: tokens[name], url: origin, httpOnly: true,
    });
    assert.equal(result.success, true);
  };
  await request("/api/host/teacher-tasks", { body: task, status: 401 });
  const published = await sync();
  assert.equal(published.taskId, task.taskId);
  const view = await page("/teacher-tasks");
  assert.match(view, /验收词书/);
  assert.match(view, /今日计划 2 词，尚未开始/);
  assert.ok(/href="\/learn"[^>]*>开始学习/.test(view), "The task page must link to learning");
  assert.match(await page("/teacher-tasks", "bob"), /暂无老师任务/);
  if (browser) {
    await switchStudent("bob");
    await browser.navigate("/teacher-tasks");
    await browser.visible("暂无老师任务");
    await switchStudent("alice");
  }

  // Make the first assigned word a previously learned, due word.
  const db = new DatabaseSync(database);
  try {
    db.prepare(`INSERT INTO "WordProgress" ("userId", "wordId", "firstLearnedAt", "dueOn", "stage")
      SELECT "id", ?, ?, ?, 2 FROM "User" WHERE "hostStudentId" = ?`)
      .run(vocabulary[0].id, Date.parse("2026-12-01T01:00:00Z"), "2026-12-11", ids.alice);
  } finally {
    db.close();
  }
  await post("/api/sessions", { action: "capacity", kind: "LEARN", capacity: 1 });
  const oldReview = (await review()).card;
  assert.equal(oldReview.wordId, vocabulary[0].id);
  const oldReviewAnswer = { action: "answer", ...refs(oldReview), answer: vocabulary[0].meaning };

  async function finishWord(expected) {
    if (browser) {
      await browseAndStartRound(browser, round, card => assert.equal(card.wordId, expected.id));
    } else {
      const state = await round();
      assert.equal(state.card.wordId, expected.id);
      await round({ action: "start-test", ...cursor(state) });
    }
    const { card } = await round();
    const answer = card.mode === "choice"
      ? { action: "answer", ...refs(card), answer: expected.meaning }
      : { action: "self-assess", ...refs(card), passed: true };
    await round(answer, "bob", 409);
    if (browser) await passRound(browser, round, meanings);
    else {
      if (card.mode === "self-assessment") await round({ action: "reveal", ...refs(card) });
      await round(answer);
    }
    assert.equal((await round()).phase, "complete");
    return answer;
  }

  if (browser) {
    browser.setScenario("老师任务页进入第一组");
    await browser.navigate("/teacher-tasks");
    await browser.visible("今日计划 2 词，尚未开始");
    const href = await browser.evaluate(() => Array.from(document.links)
      .find(link => link.textContent.trim() === "开始学习")?.getAttribute("href"));
    assert.equal(href, "/learn");
    await browser.navigate(href);
    await browser.visible("学习 1 / 1");
  }

  const firstAnswer = await finishWord(vocabulary[0]);
  await review(oldReviewAnswer, 409);
  assert.equal((await review()).card, null);
  assert.match(await page("/teacher-tasks"), /1 \/ 2 词，剩余 1 词/);
  assert.deepEqual(await sync(), published);
  assert.match(await page("/teacher-tasks"), /1 \/ 2 词，剩余 1 词/);

  // Move just past midnight Shanghai time, while preserving the original batch.
  await writeFile(join(workspace, "acceptance-clock"), nextDay);
  assert.match(await page("/teacher-tasks"), /先续做昨日剩余 1 词/);
  if (browser) {
    browser.setScenario("刷新后续旧批次并从首页重新进入");
    await browser.navigate("/learn");
    await browser.visible("本组完成");
    await browser.click("再学一组");
    await browser.visible("学习 1 / 1");
  } else {
    await round({ action: "next-group", ...cursor(await round()) });
  }
  const replay = await round(firstAnswer);
  assert.equal(replay.phase, "replayed-answer");
  assert.equal(replay.result.firstLearnedAt, "2026-12-01T01:00:00.000Z");
  assert.equal(replay.result.dueOn, "2026-12-12");
  await finishWord(vocabulary[1]);
  assert.equal((await round()).dailyPlan.status, "complete");
  assert.match(await page("/teacher-tasks"), /2 \/ 2 词，已补完/);
  assert.equal((await review()).card.wordId, vocabulary[0].id);
  await page("/");
  assert.equal((await round()).dailyPlan.status, "complete");

  if (browser) {
    await browser.visible("今日学习完成");
    await browser.navigate("/learn");
    await browser.visible("今日学习完成");
    await browser.navigate("/");
    await browser.visible("学新词");
    await browser.navigate("/learn");
    await browser.visible("今日学习完成");
    await verifyLostAnswerResponse({ workspace, database }, browser, { page, post, sync, round, switchStudent });
    await verifyConfiguredOverlap({ workspace, database }, browser, { page, sync, round, switchStudent });
    await verifyQuestionRecoveryReload(browser, { sync, switchStudent });
    await verifyMixedAnswerFeedback({ workspace }, browser, { page, post, sync, round, switchStudent });
    await verifyChineseFill(browser, { workspace, sync, round, switchStudent });
    await verifyChineseFill(browser, { workspace, sync, round, switchStudent }, "dual-fill");
    await verifyFiveMethods({ workspace }, browser, { page, post, sync, round, switchStudent });
    await verifyAudioFill({ origin, workspace, basePath: "" }, browser);
  }
  console.log(browser ? "本地浏览器整链路验收通过。" : "本地 HTTP 整链路验收通过。");
}

const httpOnly = process.argv.includes("--http-only");
const gradedAnswers = [];
const gradeServer = createServer(async (request, response) => {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  gradedAnswers.push(JSON.parse(body.messages[1].content));
  if (gradedAnswers.length === 1) response.writeHead(503).end();
  else response.end(JSON.stringify({ choices: [{ message: { content: '{"correct":false}' } }] }));
});
gradeServer.listen(0, "127.0.0.1");
await once(gradeServer, "listening");
try {
  await withTestServer({
    label: "teacher-tasks", readyPath: "/templates/wordbook.xlsx", prepare,
    overrides: {
      VOCAB_IDENTITY_MODE: "host", VOCAB_GRADING_MODE: "live",
      VOCAB_GRADING_URL: `http://127.0.0.1:${gradeServer.address().port}/chat/completions`,
      VOCAB_GRADING_MODEL: "joint-fixture", VOCAB_GRADING_API_KEY: "fixture-only",
    },
  }, async context => {
    if (httpOnly) return verifyFlow(context);
    return withBrowser(context.origin, context.workspace, browser => verifyFlow(context, browser));
  });
  if (!httpOnly) assert.deepEqual(gradedAnswers, [0, 1].map(() => ({
    word: vocabulary[0].spelling, acceptedMeaningsZh: [vocabulary[0].meaning], studentAnswerZh: jointAnswer,
  })));
} finally {
  gradeServer.closeAllConnections();
  await new Promise(resolve => gradeServer.close(resolve));
}
if (!httpOnly) {
  await withTestServer({
    label: "teacher-tasks-audio", basePath: "/vocabulary", overrides: { VOCAB_IDENTITY_MODE: "host" },
    readyPath: "/templates/wordbook.xlsx", prepare,
  }, context => withBrowser(context.origin, context.workspace, browser => verifyAudioFill(context, browser)));
}
