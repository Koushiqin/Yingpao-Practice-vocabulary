import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Prisma } from "@prisma/client";

test("configured teacher assessments through the study routes", async t => {
  const workspace = await mkdtemp(join(tmpdir(), "teacher-assessments-"));
  process.env.DATABASE_URL = "file:" + join(workspace, "study.db").replaceAll("\\", "/");
  process.env.VOCAB_IDENTITY_MODE = "host";
  let db;
  t.after(async () => {
    await db?.$disconnect();
    await rm(workspace, { force: true, recursive: true });
  });
  execFileSync(process.execPath, ["scripts/migrate.mjs"]);
  ({ db } = await import("../lib/db.ts"));
  const { POST: publishRoute } = await import("../app/api/host/teacher-tasks/route.ts");
  const { POST: rounds } = await import("../app/api/learn/rounds/route.ts");
  const { POST: legacy } = await import("../app/api/learn/route.ts");
  const settings = await import("../app/api/sessions/route.ts");
  const books = await import("../app/api/books/route.ts");
  const wordRoute = await import("../app/api/words/route.ts");
  const { withHostTeacherTaskAuthorizer } = await import("../lib/host-teacher-tasks.ts");
  const { requireStudent, withHostStudentResolver } = await import("../lib/student-identity.ts");
  const { listStudentTeacherTasks } = await import("../lib/teacher-tasks.ts");
  const now = new Date("2026-12-15T01:00:00Z");
  t.mock.timers.enable({ apis: ["Date"], now });
  const words = Array.from({ length: 9 }, (_, i) => ({ id: "word-" + i, spelling: "word-" + i, meaning: "释义-" + i }));
  await db.word.createMany({ data: words });
  await db.book.create({ data: {
    id: "test-book", kind: "SYSTEM", title: "Test book",
    members: { createMany: { data: words.map(({ id: wordId }) => ({ wordId })) } },
    teacherVersions: { create: { version: "v1", bookTitle: "Test book",
      words: { createMany: { data: words.map(({ id: wordId, meaning }, i) => ({
        wordId, position: i + 1, choiceOptions: [words[(i + 1) % words.length].meaning, meaning], choiceAnswer: meaning,
      })) } },
    } },
  } });

  async function post(route, body, status = 200, method = "POST", path = "/") {
    const response = await route(new Request("http://localhost" + path, {
      method, headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    }));
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    return result;
  }
  const as = (id, work) => withHostStudentResolver(async () => ({ hostStudentId: id }), work);
  const publish = (id, method, taskId = id, edits = {}) => withHostTeacherTaskAuthorizer(async () => true, () =>
    post(publishRoute, { taskId, studentIds: [id], assessmentMethods: typeof method === "string" ? [method] : method,
      bookId: "test-book", version: "v1", startPosition: 1, wordCount: 1, plannedDays: 1,
      startDay: "2026-12-15", publishedAt: "2026-12-14T12:00:00Z", ...edits }));
  const round = (id, body = { action: "resume" }, status) => as(id, () => post(rounds, body, status));
  const startTest = (id, { sessionId, round: number, revision }) =>
    round(id, { action: "start-test", sessionId, round: number, revision });
  const tasks = id => as(id, async () => listStudentTeacherTasks((await requireStudent()).userId, new Date()));
  const progress = async id => Object.fromEntries((await tasks(id)).map(task => [task.taskId, task.passedCount]));
  const user = async id => (await as(id, requireStudent)).userId;
  const cursor = ({ sessionId, round, revision }) => ({ sessionId, round, revision });
  const ref = ({ questionId, submissionId }) => ({ questionId, submissionId });

  await t.test("stored question methods own the card, reveal, verdict and replay rules", async () => {
    const { isAssessmentMethod } = await import("../lib/assessment-methods.ts");
    const { storedAssessmentQuestionHandler } = await import("../lib/assessment-questions.ts");
    for (const method of ["choice", "self-assessment"]) assert.equal(isAssessmentMethod(method), true);
    for (const method of ["unknown", "toString", null]) assert.equal(isAssessmentMethod(method), false);
    const identity = { wordId: "word-0", spelling: "word-0", questionId: "question", submissionId: "submission" };
    const stored = { options: ["meaning-0", "meaning-1"], meaning: "meaning-0", explanation: null, revealedAt: null };
    const selected = { action: "answer", ...ref(identity), answer: "meaning-0" };
    const self = { action: "self-assess", ...ref(identity), passed: false };
    const selfQuestion = { ...stored, assessmentMethod: "self-assessment" };
    const selfHandler = storedAssessmentQuestionHandler(selfQuestion);
    assert.deepEqual(selfHandler.card(identity, selfQuestion), { ...identity, mode: "self-assessment" });
    assert.doesNotThrow(() => selfHandler.validateReveal(selfQuestion));
    assert.throws(() => selfHandler.judge(self, selfQuestion), /请先揭晓释义/);
    const revealed = { ...selfQuestion, revealedAt: now };
    assert.equal(selfHandler.judge(self, revealed), false);
    assert.equal(selfHandler.judge({ ...self, passed: true }, revealed), true);
    assert.throws(() => selfHandler.judge(selected, revealed), { status: 400 });
    assert.equal(selfHandler.matchesSubmission(self, "false"), true);
    assert.equal(selfHandler.matchesSubmission(self, "true"), false);
    assert.equal(selfHandler.matchesSubmission(selected, selected.answer), false);

    const choiceQuestion = { ...stored, assessmentMethod: "choice" };
    const choiceHandler = storedAssessmentQuestionHandler(choiceQuestion);
    assert.deepEqual(choiceHandler.card(identity, choiceQuestion), { ...identity, mode: "choice", options: stored.options });
    assert.throws(() => choiceHandler.validateReveal(choiceQuestion), { status: 400 });
    assert.throws(() => choiceHandler.judge({ ...selected, answer: "missing" }, choiceQuestion), { status: 400 });
    assert.equal(choiceHandler.judge(selected, choiceQuestion), true);
    assert.equal(choiceHandler.judge({ ...selected, answer: "meaning-1" }, choiceQuestion), false);
    assert.equal(choiceHandler.matchesSubmission(selected, "meaning-0"), true);
    assert.equal(choiceHandler.matchesSubmission(selected, "meaning-1"), false);
    assert.equal(choiceHandler.matchesSubmission(self, "false"), false);

    const legacyChoice = { ...stored, assessmentMethod: null };
    const legacySelf = { ...legacyChoice, options: [] };
    assert.deepEqual(storedAssessmentQuestionHandler(legacyChoice).card(identity, legacyChoice),
      { ...identity, mode: "choice", options: stored.options });
    assert.deepEqual(storedAssessmentQuestionHandler(legacySelf).card(identity, legacySelf),
      { ...identity, mode: "self-assessment" });
    assert.throws(() => storedAssessmentQuestionHandler({ ...stored, assessmentMethod: "unknown" }), { status: 409 });
  });
  async function start(id, study = undefined) {
    study ??= await round(id);
    while (study.nextItemId) {
      study = await round(id, { action: "visit", ...cursor(study), itemId: study.nextItemId });
    }
    return startTest(id, study);
  }
  async function prepareAnswer(id, card, passed = true) {
    if (card.mode === "self-assessment") {
      await round(id, { action: "reveal", ...ref(card) });
      return { action: "self-assess", passed, ...ref(card) };
    }
    const meaning = words.find(word => word.id === card.wordId).meaning;
    return { action: "answer", answer: passed ? meaning : card.options.find(option => option !== meaning), ...ref(card) };
  }

  await t.test("fixed choices isolate task material by book and version", async () => {
    const bank = { id: "fixed-bank", spelling: "bank", meaning: "通用释义" };
    await db.word.create({ data: bank });
    const sources = [
      { bookId: "book-a", version: "v1", options: ["河岸", "银行"], answer: "银行" },
      { bookId: "book-a", version: "v2", options: ["河岸", "仓库"], answer: "河岸" },
      { bookId: "book-b", version: "v1", options: ["山谷", "河岸"], answer: "河岸" },
    ];
    for (const { bookId } of [sources[0], sources[2]]) {
      await db.book.create({ data: { id: bookId, kind: "SYSTEM", title: bookId } });
    }
    for (const { bookId, version, options, answer } of sources) {
      await db.teacherBookVersion.create({ data: { bookId, version, bookTitle: bookId,
        words: { create: { wordId: bank.id, position: 1, choiceOptions: options, choiceAnswer: answer } } } });
    }
    for (const alternative of sources.slice(1)) {
      const id = "fixed-" + alternative.bookId + "-" + alternative.version;
      const first = id + "-first";
      const second = id + "-second";
      await publish(id, "choice", first, { bookId: sources[0].bookId, version: sources[0].version });
      await publish(id, "choice", second, { bookId: alternative.bookId, version: alternative.version });
      let state = await start(id);
      assert.equal(state.roundTotal, 2);
      assert.equal(state.total, 1);
      const bankFirst = state.card.options.includes("银行");
      const ordered = bankFirst ? [sources[0], alternative] : [alternative, sources[0]];
      for (const [index, source] of ordered.entries()) {
        assert.equal(state.card.mode, "choice");
        assert.deepEqual(state.card.options, source.options);
        assert.deepEqual((await round(id)).card, state.card);
        state = await round(id, { action: "answer", ...ref(state.card), answer: source.answer });
        assert.equal(state.answerFeedback.correct, true);
        assert.equal(state.completed, index);
        assert.deepEqual(await progress(id), index ? { [first]: 1, [second]: 1 }
          : { [first]: Number(bankFirst), [second]: Number(!bankFirst) });
      }
    }
  });

  await t.test("invalid fixed options take the configured alternative or self-assessment fallback", async t => {
    t.mock.method(Math, "random", () => 0.75);
    for (const [i, options, answer] of [
      [0, ["河岸", "银行"], "山谷"],
      [1, ["银行", " 银行 "], "银行"],
      [2, ["银行"], "银行"],
    ]) {
      const version = "invalid-fixed-" + i;
      await db.teacherBookVersion.create({ data: { bookId: "test-book", version, bookTitle: version,
        words: { create: { wordId: words[0].id, position: 1, choiceOptions: options, choiceAnswer: answer } } } });
      for (const withAlternative of [true, false]) {
        const id = version + "-" + withAlternative;
        await publish(id, withAlternative ? ["choice", "self-assessment"] : "choice", id, { version });
        const state = await start(id);
        assert.equal(state.card.mode, "self-assessment");
        const { assessmentFallback } = await db.studyQuestion.findUniqueOrThrow({
          where: { id: state.card.questionId }, select: { assessmentFallback: true },
        });
        assert.equal(assessmentFallback, !withAlternative);
        const done = await round(id, await prepareAnswer(id, state.card));
        assert.equal(done.phase, "complete");
        assert.deepEqual(await progress(id), { [id]: 1 });
      }
    }
  });

  await t.test("a fixed question retains its options and correct answer after a word edit", async () => {
    const id = "fixed-edit";
    const { id: bookId } = await as(id, () => post(books.POST, { action: "create", title: "固定选项" }, 201));
    const word = await as(id, () => post(books.POST, {
      action: "add-word", bookId, spelling: "bank-fixed", meaning: "旧释义",
    }, 201));
    const source = { bookId: "test-book", version: id };
    await db.teacherBookVersion.create({ data: { ...source, bookTitle: id,
      words: { create: { wordId: word.id, position: 1, choiceOptions: ["河岸", "银行"], choiceAnswer: "银行" } } } });
    await publish(id, "choice", id, source);
    const before = await start(id);
    assert.deepEqual(before.card.options, ["河岸", "银行"]);
    await as(id, () => post(wordRoute.PATCH, { wordId: word.id, meaning: "新释义" }, 200, "PATCH"));
    await db.teacherBookVersionWord.update({ where: { bookId_version_wordId: { ...source, wordId: word.id } },
      data: { choiceOptions: ["银行", "河岸"], choiceAnswer: "河岸" } });
    assert.deepEqual((await round(id)).card, before.card);
    await round(id, { action: "answer", ...ref(before.card), answer: "新释义" }, 400);
    const answer = { action: "answer", ...ref(before.card), answer: "银行" };
    const done = await round(id, answer);
    assert.equal(done.phase, "complete");
    assert.equal(done.answerFeedback.correct, true);
    assert.equal((await round(id, answer)).result.meaning, "银行");
  });

  function faultTransactions(t, fault, afterCommit = () => {}) {
    const transaction = db.$transaction.bind(db);
    t.after(() => { db.$transaction = transaction; });
    db.$transaction = async (work, options) => {
      let claimed = false;
      let saved = false;
      const result = await transaction(tx => work(new Proxy(tx, {
        get(client, key) {
          if (!["word", "studyQuestion", "learnRoundQuestion", "teacherBookVersionWord"].includes(key)) return client[key];
          const delegate = client[key];
          return new Proxy(delegate, {
            get(model, operation) {
              return (...args) => {
                fault(key, operation, args[0]);
                if (key === "learnRoundQuestion" && args[0]?.data?.retryState === "claimed") claimed = true;
                if (key === "learnRoundQuestion" && args[0]?.data?.questionId) saved = true;
                return model[operation](...args);
              };
            },
          });
        },
      })), options);
      afterCommit({ claimed, saved });
      return result;
    };
  }
  const temporary = () => new Prisma.PrismaClientKnownRequestError("temporary test database failure", {
    code: "P1008", clientVersion: "test",
  });
  const retry = (id, state, status) => round(id, {
    action: "retry-question", ...cursor(state), roundQuestionId: state.roundQuestionId,
  }, status);
  const recover = (id, snapshot, status) => round(id, { action: "recover-question", ...snapshot }, status);

  await t.test("a temporary read failure pauses the original candidate until its one manual retry", async t => {
    const id = "read-before-generation";
    await publish(id, ["choice", "self-assessment"]);
    t.mock.method(Math, "random", () => 0.75);
    let failRead = true;
    let claims = 0;
    const builds = [];
    faultTransactions(t, (model, operation, args) => {
      if (model === "learnRoundQuestion" && operation === "findUniqueOrThrow" && failRead) {
        failRead = false;
        throw temporary();
      }
      if (model === "studyQuestion" && operation === "create") {
        builds.push(args.data.assessmentMethod);
        assert.equal(claims, 1);
        if (args.data.assessmentMethod === "choice") throw temporary();
      }
    }, ({ claimed }) => { if (claimed) claims++; });
    const paused = await start(id);
    assert.equal(paused.phase, "question-unavailable");
    assert.equal(paused.position, 1);
    assert.equal(paused.canRetry, true);
    assert.deepEqual(await round(id), paused);
    assert.deepEqual(builds, []);
    failRead = true;
    const interrupted = await retry(id, paused);
    assert.equal(interrupted.roundQuestionId, paused.roundQuestionId);
    assert.equal(interrupted.canRetry, false);
    assert.equal(claims, 1);
    assert.deepEqual(builds, []);
    const saved = await round(id);
    assert.equal(saved.card.mode, "self-assessment");
    assert.deepEqual(builds, ["choice", "self-assessment"]);
    assert.deepEqual(ref((await round(id)).card), ref(saved.card));
    assert.deepEqual(ref((await retry(id, paused)).card), ref(saved.card));
    assert.equal(claims, 1);
  });

  await t.test("a failed read and pause write preserve feedback and recover only the captured candidate", async t => {
    const id = "read-and-pause-unavailable";
    await publish(id, ["choice", "self-assessment"], id, { wordCount: 3 });
    t.mock.method(Math, "random", () => 0.75);
    let unavailable = false;
    let builds = 0;
    let claims = 0;
    faultTransactions(t, (model, operation, args) => {
      if (unavailable && model === "learnRoundQuestion" && (operation === "findUniqueOrThrow"
        || (operation === "updateMany" && args.data.questionPause === "retry"))) throw temporary();
      if (model === "studyQuestion" && operation === "create") builds++;
    }, ({ claimed }) => { if (claimed) claims++; });
    const first = await start(id);
    const answer = await prepareAnswer(id, first.card);
    unavailable = true;
    const blocked = await round(id, answer);
    assert.equal(blocked.phase, "question-unavailable");
    assert.equal(blocked.canRetry, false);
    assert.equal(blocked.position, 2);
    assert.deepEqual(blocked.answerFeedback, {
      ...ref(first.card), sessionId: first.sessionId, round: 1, position: 1, correct: true,
    });
    assert.deepEqual(await progress(id), { [id]: 1 });
    const snapshot = blocked.questionRecovery;
    assert.deepEqual(snapshot, {
      ...cursor(blocked), roundQuestionId: blocked.roundQuestionId, candidateIndex: 0, questionPause: null, retryState: "unused",
    });
    await recover(id, snapshot, 503);
    unavailable = false;
    const unowned = await recover("different-student", snapshot, 409);
    assert.equal(unowned.code, "question-recovery-expired");
    const missing = await recover(id, { ...snapshot, sessionId: "missing-session" }, 409);
    assert.equal(missing.code, "question-recovery-expired");
    await recover(id, { ...snapshot, candidateIndex: -1 }, 400);
    const where = { id: snapshot.roundQuestionId };
    const { candidateOrder } = await db.learnRoundQuestion.findUniqueOrThrow({ where });
    await db.learnRoundQuestion.update({ where, data: { candidateOrder: Prisma.JsonNull } });
    try {
      const conflict = await recover(id, snapshot, 409);
      assert.equal(conflict.code, undefined);
      assert.equal(conflict.message, unowned.message);
    } finally {
      await db.learnRoundQuestion.update({ where, data: { candidateOrder } });
    }
    const paused = await recover(id, snapshot);
    assert.equal(paused.roundQuestionId, snapshot.roundQuestionId);
    assert.equal(paused.position, 2);
    assert.equal(paused.canRetry, true);
    assert.equal(paused.questionRecovery, undefined);
    for (const data of [
      { candidateIndex: 0, questionPause: "later" },
      { candidateIndex: 1, questionPause: null },
      { candidateIndex: 2, questionPause: "later" },
    ]) {
      await db.learnRoundQuestion.update({ where, data });
      assert.equal((await recover(id, snapshot)).canRetry, false);
      const entry = await db.learnRoundQuestion.findUniqueOrThrow({ where });
      assert.equal(entry.candidateIndex, data.candidateIndex);
      assert.equal(entry.questionPause, data.questionPause);
      assert.equal(entry.retryState, "unused");
    }
    assert.equal(builds, 1);
    assert.equal(claims, 0);
    const saved = await round(id);
    assert.equal(saved.position, 2);
    assert.deepEqual(ref((await recover(id, snapshot)).card), ref(saved.card));
    const third = await round(id, await prepareAnswer(id, saved.card));
    assert.equal(third.position, 3);
    assert.deepEqual((await recover(id, snapshot)).card, third.card);
    assert.equal(builds, 3);
    assert.equal(claims, 0);
  });

  await t.test("temporary failure offers one retry and later fallback save failure preserves the question slot", async t => {
    const id = "retry-fallback";
    const version = "retry-limited";
    const wordId = "retry-no-distractor";
    await db.word.create({ data: { id: wordId, spelling: wordId, meaning: "retry definition", meaningEn: "retry definition" } });
    await db.teacherBookVersion.create({ data: {
      bookId: "test-book", version, bookTitle: "Retry", words: { create: { wordId, position: 1 } },
    } });
    await publish(id, ["choice", "self-assessment"], id, { version });
    t.mock.method(Math, "random", () => 0.75);
    let failChoice = true;
    let failFallback = true;
    let normalSelfAttempts = 0;
    faultTransactions(t, (model, operation, args) => {
      if (model === "teacherBookVersionWord" && operation === "findUnique" && failChoice) {
        failChoice = false;
        throw temporary();
      }
      if (model !== "studyQuestion" || operation !== "create" || args.data.assessmentMethod !== "self-assessment") return;
      if (!args.data.assessmentFallback) {
        normalSelfAttempts++;
        throw temporary();
      }
      if (failFallback) throw temporary();
    });
    const first = await start(id);
    assert.equal(first.phase, "question-unavailable");
    assert.equal(first.canRetry, true);
    assert.deepEqual(await round(id), first);
    const paused = await retry(id, first);
    assert.equal(paused.phase, "question-unavailable");
    assert.equal(paused.canRetry, false);
    assert.equal(paused.roundQuestionId, first.roundQuestionId);
    assert.equal(normalSelfAttempts, 1);
    assert.deepEqual(await round(id), paused);
    failFallback = false;
    const saved = await round(id);
    assert.equal(saved.phase, "test");
    assert.equal(saved.position, 1);
    assert.equal(saved.card.mode, "self-assessment");
    assert.deepEqual(ref((await retry(id, first)).card), ref(saved.card));
    const answer = await prepareAnswer(id, saved.card);
    await round(id, answer);
    assert.equal((await round(id, answer)).phase, "replayed-answer");
    assert.deepEqual(await progress(id), { [id]: 1 });
  });

  await t.test("answer settlement survives failure preparing the next question", async t => {
    const id = "answer-before-failure";
    await publish(id, "self-assessment", id, { wordCount: 2 });
    let failNext = false;
    faultTransactions(t, (model, operation) => {
      if (failNext && model === "studyQuestion" && operation === "create") throw temporary();
    });
    const first = await start(id);
    const answer = await prepareAnswer(id, first.card);
    failNext = true;
    const paused = await round(id, answer);
    assert.equal(paused.phase, "question-unavailable");
    assert.equal(paused.completed, 1);
    assert.equal(paused.todayLearned, 1);
    assert.deepEqual(await progress(id), { [id]: 1 });
    assert.deepEqual(paused.answerFeedback, {
      ...ref(first.card), sessionId: first.sessionId, round: 1, position: 1, correct: true,
    });
    assert.deepEqual(paused.answeredQuestion, { ...ref(first.card), sessionId: first.sessionId, round: 1 });
    const replay = await round(id, answer);
    assert.deepEqual(replay.answerFeedback, paused.answerFeedback);
    assert.deepEqual(replay.answeredQuestion, paused.answeredQuestion);
    assert.equal(replay.result.completed, 1);
    assert.equal(replay.result.dueOn, "2026-12-16");
    failNext = false;
    const second = await retry(id, paused);
    assert.equal(second.position, 2);
    assert.notEqual(second.card.questionId, first.card.questionId);
    assert.deepEqual(ref((await round(id)).card), ref(second.card));
    assert.deepEqual((await round(id, answer)).result, replay.result);
  });

  await t.test("fallback save failure offers later recovery even without a previous manual retry", async t => {
    const id = "fallback-no-retry";
    const version = "fallback-no-choice";
    const wordId = "fallback-lone-definition";
    await db.word.create({ data: { id: wordId, spelling: wordId, meaning: "unique zh", meaningZh: "unique zh" } });
    await db.teacherBookVersion.create({ data: {
      bookId: "test-book", version, bookTitle: id, words: { create: { wordId, position: 1 } },
    } });
    await publish(id, "choice", id, { version });
    let failFallback = true;
    faultTransactions(t, (model, operation, args) => {
      if (failFallback && model === "studyQuestion" && operation === "create" && args.data.assessmentFallback) {
        throw temporary();
      }
    });
    const paused = await start(id);
    assert.equal(paused.phase, "question-unavailable");
    assert.equal(paused.canRetry, false);
    assert.deepEqual(await round(id), paused);
    await retry(id, paused, 409);
    failFallback = false;
    const recovered = await round(id);
    assert.equal(recovered.card.mode, "self-assessment");
    assert.equal(recovered.position, paused.position);
  });

  await t.test("an interrupted claim resumes the same candidate and a stale retry leaves the next question alone", async t => {
    const id = "claim-before-failure";
    await publish(id, "self-assessment", id, { wordCount: 2 });
    let failSave = true;
    let interrupted = false;
    let saves = 0;
    faultTransactions(t, (model, operation) => {
      if (model === "studyQuestion" && operation === "create") {
        saves++;
        if (failSave) throw temporary();
      }
    }, ({ claimed }) => {
      if (claimed && !interrupted) {
        interrupted = true;
        throw new Error("test disconnect after commit");
      }
    });
    const first = await start(id);
    await assert.rejects(retry(id, first), /disconnect after commit/);
    assert.equal(saves, 1);
    failSave = false;
    const recovered = await round(id);
    assert.equal(recovered.card.mode, "self-assessment");
    assert.equal(saves, 2);
    assert.deepEqual(ref((await retry(id, first)).card), ref(recovered.card));
    const second = await round(id, await prepareAnswer(id, recovered.card));
    assert.equal(second.position, 2);
    const old = await retry(id, first);
    assert.equal(old.phase, "replayed-answer");
    assert.equal(old.result.completed, 1);
    assert.deepEqual((await round(id)).card, second.card);
    assert.equal(saves, 3);
  });

  await t.test("two tabs can replay the same retry without creating two questions", async t => {
    const id = "same-retry";
    await publish(id, "self-assessment");
    let saves = 0;
    faultTransactions(t, (model, operation) => {
      if (model === "studyQuestion" && operation === "create" && ++saves === 1) throw temporary();
    });
    const paused = await start(id);
    await retry("race", paused, 409);
    const [left, right] = await Promise.all([retry(id, paused), retry(id, paused)]);
    assert.deepEqual(left.card, right.card);
    assert.equal(saves, 2);
    assert.equal(left.completed, 0);
    assert.deepEqual(ref((await round(id)).card), ref(left.card));
  });

  await t.test("a lost response after saving returns the same card and never reruns the draw", async t => {
    const id = "saved-response-lost";
    await publish(id, ["choice", "self-assessment"]);
    const random = t.mock.method(Math, "random", () => 0.75);
    let lost = false;
    let writes = 0;
    faultTransactions(t, (model, operation) => {
      if (model === "studyQuestion" && operation === "create") writes++;
    }, ({ saved }) => {
      if (saved && !lost) {
        lost = true;
        throw new Error("test disconnect after saving");
      }
    });
    await assert.rejects(start(id), /disconnect after saving/);
    const recovered = await round(id);
    assert.equal(recovered.position, 1);
    assert.equal(recovered.card.mode, "choice");
    assert.deepEqual((await round(id)).card, recovered.card);
    assert.equal(writes, 1);
    assert.equal(random.mock.callCount(), 1);
  });

  await t.test("choice and self-assessment are honored and complete the task", async () => {
    for (const method of ["self-assessment", "choice"]) {
      await publish(method, method);
      const test = await startTest(method, await round(method));
      const { questionId, submissionId } = test.card;
      const ref = { questionId, submissionId };
      assert.equal(test.card.mode, method);
      assert.equal((await round(method)).card.questionId, questionId);
      if (method === "self-assessment") {
        assert.equal(test.card.meaning, undefined);
        await db.studyQuestion.update({ where: { id: questionId }, data: { options: ["meaning-0", "meaning-1"] } });
        assert.deepEqual((await round(method)).card, test.card);
        const answer = { action: "self-assess", passed: true, ...ref };
        await round(method, answer, 409);
        assert.equal((await round(method, { action: "reveal", ...ref })).card.meaning, words[0].meaning);
        assert.equal((await tasks(method))[0].passedCount, 0);
        const submitted = await round(method, answer);
        assert.equal(submitted.phase, "complete");
        assert.deepEqual((await round(method, answer)).answerFeedback, submitted.answerFeedback);
        await round(method, { action: "answer", answer: "true", ...ref }, 409);
      } else {
        assert.deepEqual(test.card.options, [words[1].meaning, words[0].meaning]);
        assert.equal((await round(method, { action: "answer", answer: words[0].meaning, ...ref })).phase, "complete");
      }
      assert.equal((await tasks(method))[0].passedCount, 1);
    }
  });

  await t.test("legacy start and rounds resume share one configured group", async () => {
    await publish("race", "choice");
    const [redirect, state] = await Promise.all([
      as("race", () => post(legacy, { action: "start" }, 409)),
      round("race"),
    ]);
    assert.equal(redirect.code, "rounds-required");
    assert.equal(state.phase, "study");
    assert.equal((await round("race")).sessionId, state.sessionId);
  });

  await t.test("configured alternatives and fallback self-assessments keep separate settlement", async t => {
    const id = "missing-distractors";
    const wordId = "no-english-distractors";
    await db.word.create({ data: {
      id: wordId, spelling: "unique", meaning: "only definition", meaningEn: "only definition",
    } });
    const version = "no-distractors";
    await db.teacherBookVersion.create({ data: {
      bookId: "test-book", version, bookTitle: "Test book", words: { create: { wordId, position: 1 } },
    } });
    await publish(id, ["choice", "self-assessment"], "available-alternative", { version });
    await publish(id, "choice", "requires-fallback", { version });
    t.mock.method(Math, "random", () => 0.75);
    let state = await start(id);
    assert.equal(state.roundTotal, 2);
    const fallbackFlags = [];
    while (state.phase === "test") {
      const { card } = state;
      assert.equal(card.mode, "self-assessment");
      const attempt = await db.learnRoundQuestion.findUniqueOrThrow({
        where: { questionId: card.questionId }, include: { question: true },
      });
      const fallback = attempt.question.assessmentFallback;
      fallbackFlags.push(fallback);
      assert.equal(attempt.question.assessmentMethod, "self-assessment");
      assert.deepEqual(attempt.candidateOrder, fallback ? ["choice"] : ["choice", "self-assessment"]);
      assert.equal(attempt.candidateIndex, 1);
      const resumed = await round(id);
      assert.deepEqual(ref(resumed.card), ref(card));
      assert.equal(resumed.card.mode, card.mode);
      const before = await progress(id);
      await round(id, { action: "reveal", ...ref(card) });
      assert.deepEqual(await progress(id), before);
      state = await round(id, { action: "self-assess", ...ref(card), passed: !fallback });
    }
    assert.deepEqual(fallbackFlags.sort(), [false, true]);
    assert.deepEqual(await progress(id), { "available-alternative": 1, "requires-fallback": 0 });
    assert.equal(state.completed, 0);
    state = await start(id, await round(id, { action: "continue", ...cursor(state) }));
    assert.equal(state.roundTotal, 1);
    state = await round(id, await prepareAnswer(id, state.card));
    assert.equal(state.completed, 1);
    assert.deepEqual(await progress(id), { "available-alternative": 1, "requires-fallback": 1 });
  });

  await t.test("each new round draws a fresh first method for the unanswered assessment", async t => {
    let draw = 0.75;
    const random = t.mock.method(Math, "random", () => draw);
    for (const [first, second] of [[0.75, 0.25], [0.25, 0.25]]) {
      const id = "random-" + first;
      draw = first;
      await publish(id, ["choice", "self-assessment"]);
      await publish(id, "choice", id + "-already-passed", { startPosition: 2 });
      let state = await start(id);
      assert.equal(state.roundTotal, 2);
      let original;
      while (state.phase === "test") {
        const { card } = state;
        const isRandom = card.wordId === "word-0";
        if (isRandom) {
          original = card;
          assert.equal(card.mode, first === 0.75 ? "choice" : "self-assessment");
          const draws = random.mock.callCount();
          assert.deepEqual((await round(id)).card, card);
          assert.equal(random.mock.callCount(), draws);
        }
        state = await round(id, await prepareAnswer(id, card, !isRandom));
      }
      assert.equal(state.phase, "mistakes");
      draw = second;
      const draws = random.mock.callCount();
      state = await start(id, await round(id, { action: "continue", ...cursor(state) }));
      assert.equal(random.mock.callCount(), draws + 1);
      assert.equal(state.roundTotal, 1);
      assert.equal(state.card.mode, "self-assessment");
      assert.notEqual(state.card.questionId, original.questionId);
      const saved = await db.studyQuestion.findMany({
        where: { id: { in: [original.questionId, state.card.questionId] } },
      });
      assert.equal(saved.length, 2);
      assert.ok(saved.every(question => question.assessmentFallback === false));
      assert.equal(saved.find(question => question.id === state.card.questionId).assessmentMethod, "self-assessment");
    }
  });

  await t.test("equal configurations share a question and a mixed group counts unique words", async () => {
    const id = "mixed";
    await publish(id, ["choice", "self-assessment"], "mixed-a");
    await publish(id, ["self-assessment", "choice", "choice"], "mixed-equal");
    await publish(id, "self-assessment", "mixed-other");
    await publish(id, undefined, "mixed-old");
    await as(id, () => post(books.POST, { action: "set-enabled", bookId: "test-book", enabled: true }));
    await as(id, () => post(settings.POST, { action: "daily-goal", goal: 1 }));
    const study = await round(id);
    assert.equal(study.total, 2);
    let state = await start(id, study);
    assert.equal(state.roundTotal, 4);
    const visited = new Set();
    while (state.phase === "test") {
      assert.ok(!visited.has(state.card.submissionId));
      visited.add(state.card.submissionId);
      state = await round(id, await prepareAnswer(id, state.card));
      const counts = await progress(id);
      assert.equal(counts["mixed-a"], counts["mixed-equal"]);
    }
    assert.equal(visited.size, 4);
    assert.equal(state.completed, 2);
    assert.equal(state.dailyPlan.autonomousPassed, 1);
    assert.deepEqual(await progress(id), { "mixed-a": 1, "mixed-equal": 1, "mixed-other": 1, "mixed-old": 1 });
  });

  await t.test("autonomous submissions and replays return the original question and round", async () => {
    const id = "mixed-answer-origin";
    await publish(id, "self-assessment");
    await as(id, () => post(books.POST, { action: "set-enabled", bookId: "test-book", enabled: true }));
    await as(id, () => post(settings.POST, { action: "daily-goal", goal: 1 }));
    let state = await start(id);
    assert.equal(state.roundTotal, 2);
    let autonomousAnswer;
    let origin;
    while (state.phase === "test") {
      const autonomous = state.card.wordId !== "word-0";
      const answer = await prepareAnswer(id, state.card, !autonomous);
      const expected = { ...ref(state.card), sessionId: state.sessionId, round: 1 };
      state = await round(id, answer);
      assert.deepEqual(state.answeredQuestion, expected);
      if (autonomous) {
        autonomousAnswer = answer;
        origin = expected;
        assert.equal(state.answerFeedback, undefined);
      }
    }
    assert.ok(autonomousAnswer);
    assert.equal(state.phase, "mistakes");
    const sameRound = await round(id, autonomousAnswer);
    assert.equal(sameRound.phase, "replayed-answer");
    assert.deepEqual(sameRound.answeredQuestion, origin);
    assert.equal(sameRound.answerFeedback, undefined);
    assert.equal(sameRound.state.round, 1);
    await round(id, { action: "continue", ...cursor(state) });
    const nextRound = await round(id, autonomousAnswer);
    assert.equal(nextRound.phase, "replayed-answer");
    assert.deepEqual(nextRound.answeredQuestion, origin);
    assert.equal(nextRound.answerFeedback, undefined);
    assert.equal(nextRound.state.round, 2);
  });

  await t.test("teacher answer feedback freezes the displayed position after an earlier word is removed", async () => {
    const id = "feedback-after-removal";
    const { id: bookId } = await as(id, () => post(books.POST, { action: "create", title: "Feedback positions" }, 201));
    const custom = await as(id, () => post(books.POST, {
      action: "add-word", bookId, spelling: "position-fixture", meaning: "position fixture",
    }, 201));
    await as(id, () => post(books.POST, { action: "set-enabled", bookId, enabled: true }));
    await as(id, () => post(settings.POST, { action: "daily-goal", goal: 1 }));
    await publish(id, "self-assessment");
    const initial = await start(id);
    // Fix the otherwise shuffled order so that the removable autonomous word comes first.
    await db.learnRoundMember.updateMany({
      where: { sessionId: initial.sessionId, item: { wordId: custom.id } }, data: { testPosition: 0 },
    });
    await db.learnRoundQuestion.updateMany({ where: { sessionId: initial.sessionId }, data: { position: 1 } });
    const first = await round(id);
    assert.equal(first.card.wordId, custom.id);
    const miss = first.card.mode === "choice"
      ? { action: "answer", ...ref(first.card), answer: first.card.options.find(option => option !== "position fixture") }
      : await prepareAnswer(id, first.card, false);
    const teacher = await round(id, miss);
    assert.equal(teacher.position, 2);
    await as(id, () => post(books.DELETE, undefined, 200, "DELETE", "/?id=" + bookId + "&wordId=" + custom.id));
    const remaining = await round(id);
    assert.equal(remaining.position, 1);
    assert.equal(remaining.roundTotal, 1);
    assert.deepEqual(ref(remaining.card), ref(teacher.card));
    const answer = await prepareAnswer(id, remaining.card);
    const submitted = await round(id, answer);
    assert.equal(submitted.answerFeedback.position, 1);
    assert.deepEqual((await round(id, answer)).answerFeedback, submitted.answerFeedback);
  });

  await t.test("eight study words create nine questions and two misses share one review card", async () => {
    const id = "nine";
    await publish(id, "choice", "nine-a", { wordCount: 8 });
    await publish(id, "self-assessment", "nine-b");
    let state = await start(id);
    assert.equal(state.total, 8);
    assert.equal(state.roundTotal, 9);
    while (state.phase === "test") {
      state = await round(id, await prepareAnswer(id, state.card, state.card.wordId !== "word-0"));
    }
    assert.equal(state.phase, "mistakes");
    assert.deepEqual(state.mistakes.map(card => card.wordId), ["word-0"]);
    assert.equal(state.completed, 7);
    state = await start(id, await round(id, { action: "continue", ...cursor(state) }));
    assert.equal(state.roundTotal, 2);
  });

  await t.test("partial passes settle only their own tasks and finish the word on the next Shanghai day", async () => {
    for (const existing of [false, true]) {
      const id = "across-day-" + existing;
      const first = "first-" + id;
      const last = "last-" + id;
      const before = new Date("2026-12-15T15:59:59Z");
      const after = new Date("2026-12-15T16:00:01Z");
      const original = new Date("2026-12-10T01:00:00Z");
      t.mock.timers.setTime(before.getTime());
      try {
        await publish(id, "choice", first);
        await publish(id, "self-assessment", last);
        const userId = await user(id);
        const where = { userId_wordId: { userId, wordId: "word-0" } };
        if (existing) await db.wordProgress.create({ data: {
          ...where.userId_wordId, firstLearnedAt: original, dueOn: "2026-12-15", stage: 2,
        } });
        let state = await start(id);
        const extra = "unbound-" + id;
        await publish(id, "choice", extra);
        const batch = await db.teacherTaskBatch.create({ data: {
          userId, taskId: extra, day: "2026-12-15", words: { create: { wordId: "word-0", position: 1 } },
        } });
        const item = await db.studyItem.findUniqueOrThrow({
          where: { sessionId_wordId: { sessionId: state.sessionId, wordId: "word-0" } },
        });
        await db.teacherStudyItemBatch.create({ data: { itemId: item.id, batchId: batch.id } });
        let passedAnswer;
        let passedFeedback;
        while (state.phase === "test") {
          const passed = state.card.mode === "choice";
          const answer = await prepareAnswer(id, state.card, passed);
          const expectedFeedback = {
            ...ref(state.card), sessionId: state.sessionId, round: 1, position: state.position, correct: passed,
          };
          state = await round(id, answer);
          assert.deepEqual(state.answerFeedback, expectedFeedback);
          if (passed) {
            passedAnswer = answer;
            passedFeedback = state.answerFeedback;
            assert.deepEqual(await progress(id), { [first]: 1, [last]: 0, [extra]: 0 });
            assert.equal(state.completed, 0);
          }
        }
        assert.deepEqual(await progress(id), { [first]: 1, [last]: 0, [extra]: 0 });
        assert.equal(state.completed, 0);
        assert.equal(state.todayLearned, 0);
        assert.equal((await db.wordProgress.findUnique({ where }))?.dueOn, existing ? "2026-12-15" : undefined);
        t.mock.timers.setTime(after.getTime());
        state = await start(id, await round(id, { action: "continue", ...cursor(state) }));
        assert.equal(state.roundTotal, 1);
        assert.equal(state.card.mode, "self-assessment");
        const answer = await prepareAnswer(id, state.card);
        const results = await Promise.all([round(id, answer), round(id, answer)]);
        assert.deepEqual(results.map(result => result.phase).sort(), ["complete", "replayed-answer"]);
        const done = results.find(result => result.phase === "complete");
        const expectedFirst = existing ? original : after;
        assert.equal(done.completed, 1);
        assert.equal(done.todayLearned, existing ? 0 : 1);
        assert.deepEqual(await progress(id), { [first]: 1, [last]: 1, [extra]: 0 });
        const replay = await round(id, passedAnswer);
        assert.deepEqual(replay.answerFeedback, passedFeedback);
        assert.equal(replay.state.round, 2);
        assert.equal(replay.result.completed, 0);
        assert.equal(replay.result.firstLearnedAt, null);
        const saved = await db.wordProgress.findUniqueOrThrow({ where });
        assert.deepEqual(saved.firstLearnedAt, expectedFirst);
        assert.equal(saved.dueOn, "2026-12-17");
        assert.equal((await round(id, answer)).result.firstLearnedAt, expectedFirst.toISOString());
      } finally {
        t.mock.timers.setTime(now.getTime());
      }
    }
  });

  await t.test("editing pending questions preserves completed assessments and removing an autonomous source preserves teacher work", async () => {
    const id = "maintain";
    const { id: bookId } = await as(id, () => post(books.POST, { action: "create", title: "Edits" }, 201));
    const add = spelling => as(id, () => post(books.POST, {
      action: "add-word", bookId, spelling, meaning: spelling,
    }, 201));
    const target = await add("before-edit");
    await add("distractor");
    await as(id, () => post(books.POST, { action: "set-enabled", bookId, enabled: true }));
    await db.teacherBookVersion.update({ where: { bookId_version: { bookId: "test-book", version: "v1" } },
      data: { words: { create: { wordId: target.id, position: 10 } } } });
    await publish(id, "choice", "maintain-a", { startPosition: 10 });
    await db.teacherTask.update({ where: { id: "maintain-a" }, data: { choicePolicy: "dynamic" } });
    await publish(id, "self-assessment", "maintain-b", { startPosition: 10 });
    await publish(id, undefined, "maintain-old", { startPosition: 10 });
    let state = await start(id);
    const answerFor = async (card, meaning) => {
      if (card.mode === "choice") return { ...ref(card), action: "answer", answer: meaning };
      assert.equal((await round(id, { ...ref(card), action: "reveal" })).card.meaning, meaning);
      return { ...ref(card), action: "self-assess", passed: true };
    };
    const first = await answerFor(state.card, "before-edit");
    state = await round(id, first);
    const stale = await answerFor(state.card, "before-edit");
    const firstProgress = await progress(id);
    assert.equal(Object.values(firstProgress).reduce((sum, count) => sum + count, 0), 1);
    const pendingKinds = async () => (await db.learnRoundQuestion.findMany({
      where: { sessionId: state.sessionId, question: { submission: null } }, orderBy: { position: "asc" },
      select: { question: { select: { assessmentMethod: true, assessmentFallback: true } } },
    })).map(({ question }) => question);
    const originalKinds = await pendingKinds();
    await as(id, () => post(wordRoute.PATCH, { wordId: target.id, meaning: "after-edit" }, 200, "PATCH"));
    assert.deepEqual(await pendingKinds(), originalKinds);
    await round(id, stale, 409);
    state = await round(id);
    assert.notEqual(state.card.questionId, stale.questionId);
    assert.equal((await round(id, first)).result.meaning, "before-edit");
    assert.deepEqual(await progress(id), firstProgress);
    await as(id, () => post(books.DELETE, undefined, 200, "DELETE", "/?id=" + bookId + "&wordId=" + target.id));
    assert.equal((await round(id)).card.questionId, state.card.questionId);
    while (state.phase === "test") state = await round(id, await answerFor(state.card, "after-edit"));
    assert.equal(state.completed, 1);
    assert.ok(Object.values(await progress(id)).every(count => count === 1));
  });
});
