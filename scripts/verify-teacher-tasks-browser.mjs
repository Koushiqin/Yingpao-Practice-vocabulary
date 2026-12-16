import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { withBrowser } from "./verification-browser.mjs";
import { browseAndStartRound, passRound } from "./verify-learning-round-browser.mjs";
import { withTestServer } from "./verification-server.mjs";

const start = "2026-12-11T15:59:00Z";
const nextDay = "2026-12-11T16:01:00Z";
const ids = { alice: "acceptance-alice", bob: "acceptance-bob", carol: "acceptance-carol", dan: "acceptance-dan" };
const tokens = { alice: randomUUID(), bob: randomUUID(), carol: randomUUID(), dan: randomUUID(), publisher: randomUUID() };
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
  await writeFile(clockFile, start);
  await writeFile(join(workspace, "lib", "acceptance-clock.ts"),
    'import { readFileSync } from "node:fs";\nexport const acceptanceNow = () => new Date(readFileSync('
    + JSON.stringify(clockFile) + ', "utf8"));\n');
  await replaceInStage(join(workspace, "lib", "student-identity.ts"), [
    ['import { notFound } from "next/navigation";', 'import { notFound } from "next/navigation";\nimport { cookies } from "next/headers";'],
    ["  const identity = await hostStudentResolvers.getStore()?.(request);",
      "  const token = (await cookies()).get(\"vocab-acceptance-student\")?.value;\n"
      + "  const fixtureId = token === " + JSON.stringify(tokens.alice) + " ? " + JSON.stringify(ids.alice)
      + " : token === " + JSON.stringify(tokens.bob) + " ? " + JSON.stringify(ids.bob)
      + " : token === " + JSON.stringify(tokens.carol) + " ? " + JSON.stringify(ids.carol)
      + " : token === " + JSON.stringify(tokens.dan) + " ? " + JSON.stringify(ids.dan) + " : undefined;\n"
      + "  const identity = fixtureId ? { hostStudentId: fixtureId } : await hostStudentResolvers.getStore()?.(request);"],
  ]);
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
      db.prepare('INSERT INTO "TeacherBookVersionWord" ("bookId", "version", "position", "wordId") VALUES (?, ?, ?, ?)')
        .run(task.bookId, task.version, index + 1, word.id);
    }
  } finally {
    db.close();
  }
}

function transport(origin) {
  async function request(path, { student, body, publisher = false, status = 200 } = {}) {
    const response = await fetch(origin + path, {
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
        if (body.action === "recover-question" && requests.length === 2) {
          const { questionRecovery, ...state } = pending;
          return Response.json({ ...state, canRetry: true });
        }
        return Response.json({ message: "验收：数据库暂不可读写" }, { status: 503 });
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
    const timeOrigin = await browser.evaluate(() => performance.timeOrigin);
    await browser.command("Page.reload");
    await browser.until("整页刷新", () => browser.evaluate(previous => performance.timeOrigin !== previous, timeOrigin));
    await browser.visible("验收：数据库暂不可读写");
    await browser.click("重新读取进度");
    await browser.visible("测试 1 / 1");
    assert.equal(await browser.buttonPresent("重试"), true);
    const { pending, requests } = await browser.evaluate(() => ({
      pending: JSON.parse(sessionStorage.getItem("fixture-pending")),
      requests: JSON.parse(sessionStorage.getItem("fixture-recovery-requests")),
    }));
    const expected = { action: "recover-question", ...pending.questionRecovery };
    assert.deepEqual(requests, [expected, expected]);
  } finally {
    await browser.command("Page.removeScriptToEvaluateOnNewDocument", { identifier });
  }
  console.log("整页刷新恢复通过：原考核游标保留，重读进度后仍有一次手动重试。");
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
  }
  console.log(browser ? "本地浏览器整链路验收通过。" : "本地 HTTP 整链路验收通过。");
}

const httpOnly = process.argv.includes("--http-only");
await withTestServer({
  label: "teacher-tasks", overrides: { VOCAB_IDENTITY_MODE: "host" },
  readyPath: "/templates/wordbook.xlsx", prepare,
}, async context => {
  if (httpOnly) return verifyFlow(context);
  return withBrowser(context.origin, context.workspace, browser => verifyFlow(context, browser));
});
