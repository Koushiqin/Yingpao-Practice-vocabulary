import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("Chinese fill-ins through teacher publish and learn routes", async t => {
  const workspace = await mkdtemp(join(tmpdir(), "teacher-fill-"));
  process.env.DATABASE_URL = "file:" + join(workspace, "study.db").replaceAll("\\", "/");
  process.env.VOCAB_IDENTITY_MODE = "host";
  execFileSync(process.execPath, ["scripts/migrate.mjs"]);
  const { db } = await import("../lib/db.ts");
  t.after(async () => {
    await db.$disconnect();
    await rm(workspace, { recursive: true, force: true });
  });
  const { POST: publishRoute } = await import("../app/api/host/teacher-tasks/route.ts");
  const { POST: rounds } = await import("../app/api/learn/rounds/route.ts");
  const { POST: books } = await import("../app/api/books/route.ts");
  const { PATCH: words } = await import("../app/api/words/route.ts");
  const { withHostTeacherTaskAuthorizer } = await import("../lib/host-teacher-tasks.ts");
  const { requireStudent, withHostStudentResolver } = await import("../lib/student-identity.ts");
  const { listStudentTeacherTasks } = await import("../lib/teacher-tasks.ts");
  const initialTime = new Date("2026-12-16T15:59:59Z");
  t.mock.timers.enable({ apis: ["Date"], now: initialTime });
  const code = "english-to-chinese-fill";
  await db.word.create({ data: { id: "bank", spelling: "bank", meaning: "银行；河岸", meaningZh: "银行；河岸" } });
  for (const [bookId, versions] of [["book-a", ["v1", "v2"]], ["book-b", ["v1"]]]) {
    await db.book.create({ data: { id: bookId, kind: "SYSTEM", title: bookId,
      teacherVersions: { create: versions.map(version => ({ version, bookTitle: bookId,
        words: { create: { wordId: "bank", position: 1 } } })) } } });
  }
  const primary = { bookId: "book-a", version: "v1" };
  const as = (id, work) => withHostStudentResolver(async () => ({ hostStudentId: id }), work);
  const post = async (route, input, status = 200, method = "POST") => {
    const response = await route(new Request("http://localhost", { method,
      headers: { "content-type": "application/json" }, body: JSON.stringify(input) }));
    const body = await response.json();
    assert.equal(response.status, status, JSON.stringify(body));
    return body;
  };
  const publish = (id, taskId = id, source = primary, assessmentMethods = [code]) =>
    withHostTeacherTaskAuthorizer(async () => true, () => post(publishRoute, {
      ...source, taskId, studentIds: [id], assessmentMethods, startPosition: 1, wordCount: 1, plannedDays: 1,
      startDay: "2026-12-16", publishedAt: "2026-12-15T12:00:00Z",
    }));
  const round = (id, body = { action: "resume" }, status) => as(id, () => post(rounds, body, status));
  const cursor = ({ sessionId, round, revision }) => ({ sessionId, round, revision });
  const ref = ({ questionId, submissionId }) => ({ questionId, submissionId });
  const start = async (id, study) => round(id, { action: "start-test", ...cursor(study ?? await round(id)) });
  const fill = (card, answerZh) => ({ action: "fill-answer", ...ref(card), answerZh });
  const tasksFor = id => as(id, async () => listStudentTeacherTasks((await requireStudent()).userId, new Date()));
  const counts = async id => Object.fromEntries((await tasksFor(id)).map(task => [task.taskId, task.passedCount]));
  const withGrader = async (grader, work) => (await import("../lib/assessment-grading.ts")).withChineseGrader(grader, work);
  const meanings = (source, values, wordId = "bank") => db.teacherBookVersionWord.update({
    where: { bookId_version_wordId: { ...source, wordId } }, data: { meaningsZh: values.map(meaning =>
      typeof meaning === "string" ? { meaning } : meaning) },
  });

  await t.test("an overlong answer can be corrected without locking or grading the original text", async () => {
    await publish("answer-length");
    await meanings(primary, ["银行"]);
    const { card } = await start("answer-length");
    await withGrader(() => assert.fail("oversized answers must not reach grading"), async () => {
      const failure = await round("answer-length", fill(card, "字".repeat(501)), 400);
      assert.match(failure.message, /最多.*500/);
      assert.deepEqual((await round("answer-length")).card, card);
      assert.equal((await round("answer-length", fill(card, " 银行 "))).answerFeedback.correct, true);
      const saved = await db.studySubmission.findUniqueOrThrow({ where: { questionId: card.questionId } });
      assert.equal(saved.answer, " 银行 ");
    });
  });

  await t.test("english fill uses only its book meanings and isolates the book and version", async t => {
    await publish("alias");
    const alternatives = [{ bookId: "book-a", version: "v2" }, { bookId: "book-b", version: "v1" }];
    await meanings(primary, [{ meaning: "银行", aliases: ["金融机构"] }]);
    for (const source of alternatives) await meanings(source, ["河岸"]);
    let gradingCalls = 0;
    await withGrader(input => {
      gradingCalls++;
      assert.deepEqual(input, { word: "bank", acceptedMeaningsZh: ["银行", "金融机构"], studentAnswerZh: "河岸" });
      return { correct: false };
    }, async () => {
      const { card } = await start("alias");
      assert.equal(card.mode, code);
      assert.equal(card.spelling, "bank");
      assert.equal(card.acceptedMeaningsZh, undefined);
      assert.equal(card.meaning, undefined);
      await round("alias", { ...fill(card, "银行"), answerEn: "bank" }, 400);
      await round("alias", fill(card, "  "), 400);
      assert.equal((await round("alias", fill(card, " 金融机构 "))).answerFeedback.correct, true);
      assert.equal(gradingCalls, 0);
      await publish("out-of-range");
      const other = await start("out-of-range");
      assert.equal((await round("out-of-range", fill(other.card, "河岸"))).answerFeedback.correct, false);
      assert.equal(gradingCalls, 1);
    });
    for (const [index, source] of alternatives.entries()) {
      const id = index === 0 ? "same-book-different-version" : "different-book-same-version";
      await t.test(id, async () => {
        const bankTask = id + "-bank";
        const shoreTask = id + "-shore";
        await publish(id, bankTask, primary);
        await publish(id, shoreTask, source);
        const active = await start(id);
        assert.equal(active.roundTotal, 2);
        assert.equal(active.total, 1);
        assert.deepEqual(await counts(id), { [bankTask]: 0, [shoreTask]: 0 });

        // Use the saved reference to answer the first displayed question correctly in either shuffle order.
        const { fillSnapshot } = await db.studyQuestion.findUniqueOrThrow({ where: { id: active.card.questionId } });
        const firstAnswer = fillSnapshot.acceptedMeaningsZh[0];
        assert.ok(firstAnswer === "银行" || firstAnswer === "河岸");
        const bankFirst = firstAnswer === "银行";
        const firstTask = bankFirst ? bankTask : shoreTask;
        const secondTask = bankFirst ? shoreTask : bankTask;
        const first = await round(id, fill(active.card, firstAnswer));
        assert.equal(first.answerFeedback.correct, true);
        assert.equal(first.phase, "test");
        assert.equal(first.position, 2);
        assert.equal(first.completed, 0);
        assert.equal(first.todayLearned, 0);
        assert.deepEqual(await counts(id), { [firstTask]: 1, [secondTask]: 0 });

        const nextAnswer = bankFirst ? "河岸" : "银行";
        const second = await round(id, fill(first.card, nextAnswer));
        assert.equal(second.answerFeedback.correct, true);
        assert.equal(second.phase, "complete");
        assert.equal(second.completed, 1);
        assert.equal(second.todayLearned, 1);
        assert.deepEqual(await counts(id), { [bankTask]: 1, [shoreTask]: 1 });
      });
    }
    t.mock.method(Math, "random", () => 0);
    const methods = [code, "self-assessment"];
    await publish("shared-self", "bank-self", primary, methods);
    await publish("shared-self", "shore-self", alternatives[1], methods);
    const self = await start("shared-self");
    assert.equal(self.card.mode, "self-assessment");
    assert.equal(self.roundTotal, 2);
    await round("shared-self", { action: "reveal", ...ref(self.card) });
    const passed = await round("shared-self", { action: "self-assess", ...ref(self.card), passed: true });
    assert.equal(passed.completed, 0);
    assert.deepEqual(Object.values(await counts("shared-self")).sort(), [0, 1]);
  });

  await t.test("reference fallback and mistakes retain the existing word card", async () => {
    await meanings(primary, []);
    const check = async (id, answer, expectedReferences, correct) => {
      await publish(id);
      const active = await start(id);
      let calls = 0;
      const result = await withGrader(input => {
        calls++;
        assert.deepEqual(input.acceptedMeaningsZh, expectedReferences);
        return { correct };
      }, () => round(id, fill(active.card, answer)));
      assert.equal(calls, 1);
      assert.equal(result.answerFeedback.correct, correct);
      return result;
    };
    await check("only-field", "办理存贷款业务", ["银行；河岸"], true);
    // Reference and display are independent: the legacy word-card meaning is still available.
    await db.word.update({ where: { id: "bank" }, data: { meaningZh: null } });
    const legacy = await check("legacy-display", "东西", [], false);
    assert.equal(legacy.mistakes[0].meaning, "银行；河岸");
    await db.word.update({ where: { id: "bank" }, data: { meaning: "financial institution", meaningEn: "financial institution" } });
    await check("no-reference-synonym", "河岸", [], true);
    const missed = await check("english-display", "金融机构以及铁路", [], false);
    assert.equal(missed.phase, "mistakes");
    assert.deepEqual(missed.mistakes.map(({ spelling, explanation }) => [spelling, explanation?.meaningEn]),
      [["bank", "financial institution"]]);
    const next = await round("english-display", { action: "continue", ...cursor(missed) });
    assert.equal((await start("english-display", next)).card.mode, code);
  });

  await t.test("default mock grades acceptance words and rejects incomplete or mixed meanings", async t => {
    const originalMode = process.env.VOCAB_GRADING_MODE;
    delete process.env.VOCAB_GRADING_MODE;
    t.after(() => {
      if (originalMode === undefined) delete process.env.VOCAB_GRADING_MODE;
      else process.env.VOCAB_GRADING_MODE = originalMode;
    });

    async function makeSource(version, wordId, references) {
      const source = { bookId: primary.bookId, version };
      await db.teacherBookVersion.create({ data: { ...source, bookTitle: version,
        words: { create: { wordId, position: 1 } } } });
      await meanings(source, references, wordId);
      return source;
    }

    async function checkSnapshot(card, word, acceptedMeaningsZh) {
      assert.equal(card.mode, code);
      const { fillSnapshot } = await db.studyQuestion.findUniqueOrThrow({
        where: { id: card.questionId }, select: { fillSnapshot: true },
      });
      assert.deepEqual(fillSnapshot, { word, acceptedMeaningsZh });
    }

    for (const { id, spelling, meaning, references, answer } of [
      { id: "mock-apple", spelling: "apple", meaning: "苹果", references: [], answer: "苹果" },
      { id: "mock-capitalized-bank", spelling: "Bank", meaning: "银行", references: ["银行"],
        answer: "办理存贷款的金融机构" },
    ]) {
      await t.test(spelling + " is accepted through the default mock", async () => {
        await db.word.create({ data: { id, spelling, meaning } });
        const source = await makeSource(id, id, references);
        await publish(id, id, source);
        const { card } = await start(id);
        await checkSnapshot(card, spelling, references);
        assert.ok(!references.includes(answer));
        const result = await round(id, fill(card, answer));
        assert.equal(result.phase, "complete");
        assert.equal(result.answerFeedback.correct, true);
      });
    }

    await db.word.update({ where: { id: "bank" }, data: { meaningZh: null } });
    for (const [label, references] of [["with-reference", ["银行"]], ["without-reference", []]]) {
      const source = await makeSource(label, "bank", references);
      for (const [index, answer] of ["金融机构", "存款", "银行、铁路"].entries()) {
        await t.test(`${label} rejects ${answer} and allows a correct answer next round`, async () => {
          const id = `mock-${label}-${index}`;
          await publish(id, id, source);
          const first = await start(id);
          await checkSnapshot(first.card, "bank", references);
          const wrong = await round(id, fill(first.card, answer));
          assert.equal(wrong.phase, "mistakes");
          assert.equal(wrong.answerFeedback.correct, false);
          assert.deepEqual(wrong.mistakes.map(({ wordId }) => wordId), ["bank"]);
          assert.deepEqual(await counts(id), { [id]: 0 });

          const study = await round(id, { action: "continue", ...cursor(wrong) });
          const retake = await start(id, study);
          assert.equal(retake.round, first.round + 1);
          await checkSnapshot(retake.card, "bank", references);
          const done = await round(id, fill(retake.card, "办理存贷款的金融机构"));
          assert.equal(done.phase, "complete");
          assert.equal(done.answerFeedback.correct, true);
          assert.deepEqual(await counts(id), { [id]: 1 });
        });
      }
    }
  });

  await t.test("pending fill survives reload and rejects late grading results across learning days", async () => {
    const id = "pending";
    const { id: bookId } = await as(id, () => post(books, { action: "create", title: "快照验收" }, 201));
    const word = await as(id, () => post(books, {
      action: "add-word", bookId, spelling: "snapshotbank", meaningZh: "银行", meaningEn: "",
    }, 201));
    await db.teacherBookVersion.create({ data: { ...primary, version: id, bookTitle: id,
      words: { create: { wordId: word.id, position: 1 } } } });
    await publish(id, id, { ...primary, version: id });
    const { card } = await start(id);
    const edit = (meaningZh) => as(id, () => post(words, { wordId: word.id, meaningZh, meaningEn: "" }, 200, "PATCH"));
    const original = fill(card, "办理存贷款业务");
    await edit("河岸");
    const checkInput = input => assert.deepEqual(input, {
      word: "snapshotbank", acceptedMeaningsZh: ["银行"], studentAnswerZh: original.answerZh,
    });
    const failed = await withGrader(input => { checkInput(input); throw new Error("test timeout"); }, () => round(id, original));
    assert.deepEqual(failed.card.pendingGrading, { status: "retry", answerZh: original.answerZh });
    assert.deepEqual((await round(id)).card, failed.card);
    assert.equal(failed.completed, 0);
    const failureKind = async () => (await db.pendingAssessmentGrading.findUniqueOrThrow({
      where: { questionId: card.questionId }, select: { failure: true },
    })).failure;
    assert.equal(await failureKind(), "call-failure");
    await edit("山谷");
    const retry = { action: "retry-grading", ...ref(card) };
    const invalid = await withGrader(input => { checkInput(input); return { correct: "false" }; }, () => round(id, retry));
    assert.deepEqual(invalid.card, failed.card);
    assert.equal(invalid.answerFeedback, undefined);
    assert.equal(await failureKind(), "invalid-response");
    await round(id, fill(card, "其他答案"), 409);
    await round("wrong-student", retry, 409);
    let entered;
    let finish;
    const called = new Promise(resolve => { entered = resolve; });
    const release = new Promise(resolve => { finish = resolve; });
    const late = withGrader(async input => { checkInput(input); entered(); return release; }, () => round(id, retry));
    let retryEntered;
    let finishRetry;
    const retryCalled = new Promise(resolve => { retryEntered = resolve; });
    const releaseRetry = new Promise(resolve => { finishRetry = resolve; });
    let winningRetry;
    try {
      await Promise.race([called, late.then(() => assert.fail("grading was never claimed"))]);
      const where = { questionId: card.questionId };
      const oldClaim = await db.pendingAssessmentGrading.findUniqueOrThrow({ where });
      const concurrent = await withGrader(() => assert.fail("duplicate grading call"), () => round(id, original));
      assert.equal(concurrent.card.pendingGrading.status, "grading");
      assert.deepEqual(await counts(id), { [id]: 0 });
      t.mock.timers.setTime(Date.parse("2026-12-16T16:00:01Z"));
      assert.equal((await round(id)).card.pendingGrading.status, "grading");
      t.mock.timers.setTime(Date.parse("2026-12-16T16:00:31Z"));
      assert.equal((await round(id)).card.pendingGrading.status, "retry");
      winningRetry = withGrader(async input => { checkInput(input); retryEntered(); return releaseRetry; }, () => round(id, retry));
      await Promise.race([retryCalled, winningRetry.then(() => assert.fail("retry was never claimed"))]);
      const currentClaim = await db.pendingAssessmentGrading.findUniqueOrThrow({ where });
      assert.notEqual(currentClaim.claimId, oldClaim.claimId);
      finish({ correct: true });
      const stale = await late;
      assert.equal(stale.card.pendingGrading.status, "grading");
      assert.equal(stale.answerFeedback, undefined);
      assert.equal(stale.completed, 0);
      assert.equal(stale.todayLearned, 0);
      assert.deepEqual(await counts(id), { [id]: 0 });
      assert.deepEqual(await db.pendingAssessmentGrading.findUniqueOrThrow({ where }), currentClaim);
      assert.equal(await db.studySubmission.findUnique({ where }), null);
      finishRetry({ correct: true });
      const done = await winningRetry;
      assert.equal(done.phase, "complete");
      assert.equal(done.todayLearned, 1);
      assert.equal(done.completed, 1);
      const replay = await round(id, original);
      assert.equal(replay.phase, "replayed-answer");
      assert.equal(replay.result.correct, true);
      assert.equal(replay.result.firstLearnedAt, "2026-12-16T16:00:31.000Z");
      assert.equal(replay.result.dueOn, "2026-12-18");
      assert.deepEqual(await counts(id), { [id]: 1 });
    } finally {
      finish({ correct: false });
      finishRetry({ correct: true });
      await late.catch(() => {});
      await winningRetry?.catch(() => {});
      t.mock.timers.setTime(initialTime.getTime());
    }
  });

  await t.test("a lost fill settlement response replays the original verdict without settling twice", async () => {
    const id = "lost-fill-settlement";
    await meanings(primary, ["银行"]);
    await publish(id);
    const { card } = await start(id);
    const answer = fill(card, " 办理存贷款的金融机构 ");
    const retry = { action: "retry-grading", ...ref(card) };
    const where = { questionId: card.questionId };
    let gradingCalls = 0;
    const transaction = db.$transaction;
    db.$transaction = async (...args) => {
      const result = await transaction.apply(db, args);
      if (result?.answerFeedback?.correct) throw new Error("disconnected after fill settlement commit");
      return result;
    };
    const grade = async ({ studentAnswerZh }) => {
      gradingCalls++;
      assert.equal(studentAnswerZh, answer.answerZh);
      return { correct: true };
    };
    try {
      await assert.rejects(withGrader(grade, () => round(id, answer)), /disconnected after fill settlement commit/);
    } finally {
      db.$transaction = transaction;
    }

    assert.equal(await db.pendingAssessmentGrading.findUnique({ where }), null);
    assert.deepEqual(await counts(id), { [id]: 1 });
    const settled = await round(id);
    assert.equal(settled.phase, "complete");
    assert.equal(settled.completed, 1);
    assert.equal(settled.todayLearned, 1);

    const replay = await withGrader(grade, () => round(id, answer));
    assert.equal(replay.phase, "replayed-answer");
    assert.equal(replay.result.correct, true);
    assert.equal(replay.result.firstLearnedAt, initialTime.toISOString());
    assert.equal(replay.result.dueOn, "2026-12-17");
    assert.deepEqual(await withGrader(grade, () => round(id, retry)), replay);
    assert.equal(gradingCalls, 1);
    assert.deepEqual(await counts(id), { [id]: 1 });
  });
});
