import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("teacher listening assessments through the study and audio routes", async t => {
  const workspace = await mkdtemp(join(tmpdir(), "teacher-audio-"));
  const assetDir = join(workspace, "audio");
  const assetId = randomUUID();
  const assetPath = join(assetDir, assetId + ".mp3");
  const mp3 = await readFile(new URL("./fixtures/assessment-tone.mp3", import.meta.url));
  await mkdir(assetDir);
  process.env.DATABASE_URL = "file:" + join(workspace, "test.db").replaceAll("\\", "/");
  process.env.VOCAB_IDENTITY_MODE = "host";
  process.env.VOCAB_ASSESSMENT_AUDIO_DIR = assetDir;
  delete process.env.VOCAB_BASE_PATH;
  execFileSync(process.execPath, ["scripts/migrate.mjs"]);
  const { db } = await import("../lib/db.ts");
  t.after(async () => {
    await db.$disconnect();
    await rm(workspace, { recursive: true, force: true });
  });
  const { POST: publishRoute } = await import("../app/api/host/teacher-tasks/route.ts");
  const { POST: rounds } = await import("../app/api/learn/rounds/route.ts");
  const { withHostStudentResolver, requireStudent } = await import("../lib/student-identity.ts");
  const { withHostTeacherTaskAuthorizer } = await import("../lib/host-teacher-tasks.ts");
  const { listStudentTeacherTasks } = await import("../lib/teacher-tasks.ts");
  const { withChineseGrader } = await import("../lib/assessment-grading.ts");
  const mode = "audio-to-chinese-fill";
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-16T03:00:00Z") });
  await db.word.create({ data: { id: "private-word-id", spelling: "bank", meaning: "银行", meaningZh: "银行" } });
  await db.book.create({ data: { id: "audio-book", kind: "SYSTEM", title: "Audio",
    teacherVersions: { create: { version: "v1", bookTitle: "Audio",
      words: { create: { wordId: "private-word-id", position: 1 } } } } } });
  const post = async (route, input, status = 200) => {
    const response = await route(new Request("http://localhost", { method: "POST",
      headers: { "content-type": "application/json" }, body: JSON.stringify(input) }));
    const body = await response.json();
    assert.equal(response.status, status, JSON.stringify(body));
    return body;
  };
  const as = (id, work) => withHostStudentResolver(async () => ({ hostStudentId: id }), work);
  const publish = (id, assessmentMethods = [mode], studentId = id) => withHostTeacherTaskAuthorizer(async () => true, () =>
    post(publishRoute, { bookId: "audio-book", version: "v1", taskId: id, studentIds: [studentId], assessmentMethods,
      startPosition: 1, wordCount: 1, plannedDays: 1, startDay: "2026-12-16", publishedAt: "2026-12-15T12:00:00Z" }));
  const round = (id, input = { action: "resume" }, status) => as(id, () => post(rounds, input, status));
  const cursor = ({ sessionId, round, revision }) => ({ sessionId, round, revision });
  const ref = ({ questionId, submissionId }) => ({ questionId, submissionId });
  const start = async (id, study) => round(id, { action: "start-test", ...cursor(study ?? await round(id)) });
  const check = (id, card) => round(id, { action: "check-question-audio", ...ref(card) });
  const fill = (id, card, answerZh, status) => round(id, { action: "fill-answer", ...ref(card), answerZh }, status);
  const tasks = id => as(id, async () => listStudentTeacherTasks((await requireStudent()).userId, new Date()));
  const progress = async id => (await tasks(id))[0].passedCount;
  async function media(id, url) {
    const { GET } = await import("../app/api/learn/rounds/audio/[scope]/[ref]/route.ts");
    const [, scope, ref] = url.match(/\/audio\/([^/]+)\/([^/]+)$/) ?? [];
    assert.ok(scope && ref, url);
    return as(id, () => GET(new Request("http://localhost" + url), { params: Promise.resolve({ scope, ref }) }));
  }

  await t.test("audio fill keeps its question on temporary playback failures", async () => {
    await publish("audio");
    await db.assessmentAudioAsset.create({ data: { id: assetId, wordId: "private-word-id" } });
    const title = Buffer.from("bank");
    const titleFrame = Buffer.concat([Buffer.from("TIT2"), Buffer.from([0, 0, 0, title.length + 1, 0, 0, 3]), title]);
    const id3 = Buffer.concat([Buffer.from("ID3"), Buffer.from([4, 0, 0, 0, 0, 0, titleFrame.length]), titleFrame]);
    const trailingTag = Buffer.alloc(128);
    trailingTag.write("TAGbank");
    await writeFile(assetPath, Buffer.concat([id3, mp3, trailingTag]));
    const study = await round("audio");
    assert.equal(study.phase, "study");
    assert.match(study.card.audioUrl, /^\/api\/learn\/rounds\/audio\/study\//);
    assert.equal((await media("intruder", study.card.audioUrl)).status, 404);
    const lesson = await media("audio", study.card.audioUrl);
    assert.equal(lesson.status, 200);
    assert.equal(lesson.headers.get("content-type"), "audio/mpeg");
    const first = await start("audio", study);
    assert.equal(first.card.mode, mode);
    assert.deepEqual(Object.keys(first.card).sort(), ["audioUrl", "mode", "questionId", "submissionId"]);
    assert.doesNotMatch(JSON.stringify(first), /bank|银行|private-word-id|acceptedMeaningsZh/);
    assert.equal((await media("audio", study.card.audioUrl)).status, 404);
    assert.equal((await media("intruder", first.card.audioUrl)).status, 404);
    const audio = await media("audio", first.card.audioUrl);
    assert.equal(audio.status, 200);
    assert.doesNotMatch(JSON.stringify([...audio.headers]), /bank|private-word-id|filename|location/i);
    assert.deepEqual(Buffer.from(await audio.arrayBuffer()), mp3);
    let retriedCard;
    process.env.VOCAB_ASSESSMENT_AUDIO_DIR = join(workspace, "unavailable");
    try {
      assert.equal((await media("audio", first.card.audioUrl)).status, 503);
      assert.deepEqual(await check("audio", first.card), first);
      await publish("initial-temporary");
      const unavailable = await start("initial-temporary");
      assert.equal(unavailable.phase, "question-unavailable");
      assert.equal(unavailable.canRetry, true);
      process.env.VOCAB_ASSESSMENT_AUDIO_DIR = assetDir;
      const recovered = await round("initial-temporary", {
        action: "retry-question", ...cursor(unavailable), roundQuestionId: unavailable.roundQuestionId,
      });
      assert.equal(recovered.card.mode, mode);
      retriedCard = recovered.card;
    } finally {
      process.env.VOCAB_ASSESSMENT_AUDIO_DIR = assetDir;
    }
    process.env.VOCAB_BASE_PATH = "/vocabulary";
    try {
      const resumed = await round("audio");
      assert.deepEqual(ref(resumed.card), ref(first.card));
      assert.equal(resumed.card.audioUrl, "/vocabulary" + first.card.audioUrl);
      assert.equal((await media("audio", resumed.card.audioUrl)).status, 200);
    } finally {
      delete process.env.VOCAB_BASE_PATH;
    }
    assert.equal((await fill("audio", first.card, "银行")).phase, "complete");
    assert.equal((await media("audio", first.card.audioUrl)).status, 404);
    await rm(assetPath);
    const retriedEntry = await db.learnRoundQuestion.findFirstOrThrow({ where: { questionId: retriedCard.questionId } });
    assert.equal(retriedEntry.retryState, "finished");
    const retriedReplacement = await check("initial-temporary", retriedCard);
    assert.equal(retriedReplacement.card.mode, "self-assessment");
    const persisted = await db.learnRoundQuestion.findUniqueOrThrow({ where: { id: retriedEntry.id } });
    assert.equal(persisted.retryState, "finished");
    await publish("initial-missing");
    const missing = await start("initial-missing");
    assert.equal(missing.card.mode, "self-assessment");
    assert.equal(missing.position, 1);
  });

  await t.test("corrupt audio is skipped before and after question creation", async t => {
    await t.test("a four-byte false header cannot generate a listening question", async () => {
      await writeFile(assetPath, Buffer.from([0xff, 0xe0, 0, 0]));
      await publish("corrupt-initial");
      const first = await start("corrupt-initial");
      assert.equal(first.card.mode, "self-assessment");
      assert.equal(first.position, 1);
    });

    await t.test("a truncated last frame replaces the question and preserves task ownership", async () => {
      const student = "corrupt-replacement";
      const dualMode = "audio-to-english-chinese-fill";
      await writeFile(assetPath, mp3);
      await publish("corrupt-single", [mode], student);
      await publish("corrupt-dual", [dualMode], student);
      const original = await start(student);
      assert.equal(original.roundTotal, 2);
      assert.ok([mode, dualMode].includes(original.card.mode));
      const dual = original.card.mode === dualMode;
      const boundTask = dual ? "corrupt-dual" : "corrupt-single";
      const otherTask = dual ? "corrupt-single" : "corrupt-dual";

      await writeFile(assetPath, mp3.subarray(0, -1));
      const replacement = await check(student, original.card);
      assert.equal(replacement.card.mode, "self-assessment");
      assert.equal(replacement.position, original.position);
      assert.equal(replacement.roundTotal, original.roundTotal);
      assert.notEqual(replacement.card.questionId, original.card.questionId);
      assert.equal((await media(student, original.card.audioUrl)).status, 404);
      await round(student, { action: "fill-answer", ...ref(original.card), answerZh: "银行",
        ...(dual && { answerEn: "bank" }) }, 409);
      assert.deepEqual((await check(student, original.card)).card, replacement.card);

      await writeFile(assetPath, mp3);
      await round(student, { action: "reveal", ...ref(replacement.card) });
      const next = await round(student, { action: "self-assess", ...ref(replacement.card), passed: true });
      assert.equal(next.position, original.position + 1);
      assert.equal(next.card.mode, dual ? mode : dualMode);
      assert.equal(next.todayLearned, 0);
      assert.deepEqual(Object.fromEntries((await tasks(student)).map(({ taskId, passedCount }) => [taskId, passedCount])),
        { [boundTask]: 1, [otherTask]: 0 });
    });
  });

  await t.test("confirmed audio loss and answer acceptance are mutually exclusive", async () => {
    await writeFile(assetPath, mp3);
    await publish("answer-first");
    const accepted = await start("answer-first");
    let entered;
    let finish;
    const called = new Promise(resolve => { entered = resolve; });
    const hold = new Promise(resolve => { finish = resolve; });
    const pending = withChineseGrader(async () => { entered(); return hold; }, () =>
      fill("answer-first", accepted.card, "办理存贷款的机构"));
    try {
      await Promise.race([called, pending.then(() => assert.fail("answer did not enter grading"))]);
      await rm(assetPath);
      const checked = await check("answer-first", accepted.card);
      assert.deepEqual(ref(checked.card), ref(accepted.card));
      assert.equal(checked.card.pendingGrading.status, "grading");
      assert.equal(await progress("answer-first"), 0);
      finish({ correct: true });
      assert.equal((await pending).answerFeedback.correct, true);
      assert.equal(await progress("answer-first"), 1);
    } finally {
      finish({ correct: true });
      await pending.catch(() => {});
    }

    for (const disconnect of [false, true]) {
      const id = disconnect ? "lost-replacement" : "replacement-first";
      await writeFile(assetPath, mp3);
      await publish(id);
      const original = await start(id);
      const where = { questionId: original.card.questionId };
      const entry = await db.learnRoundQuestion.findFirstOrThrow({ where });
      await rm(assetPath);
      const transaction = db.$transaction.bind(db);
      let replacement;
      if (disconnect) {
        db.$transaction = async (...args) => {
          const value = await transaction(...args);
          if (value?.phase === "question-unavailable") throw new Error("disconnected after replacement commit");
          return value;
        };
        try {
          await assert.rejects(check(id, original.card), /disconnected after replacement commit/);
        } finally {
          db.$transaction = transaction;
        }
        const committed = await db.learnRoundQuestion.findUniqueOrThrow({ where: { id: entry.id } });
        assert.equal(committed.questionId, null);
        assert.equal(committed.candidateIndex, entry.candidateIndex + 1);
        assert.equal((await media(id, original.card.audioUrl)).status, 404);
        await fill(id, original.card, "银行", 409);
        assert.equal(await progress(id), 0);
        const [resumed, repeatedCheck] = await Promise.all([round(id), check(id, original.card)]);
        assert.deepEqual(resumed.card, repeatedCheck.card);
        replacement = resumed;
      } else {
        replacement = await check(id, original.card);
      }
      assert.equal(replacement.card.mode, "self-assessment");
      assert.equal(replacement.position, original.position);
      assert.notEqual(replacement.card.questionId, original.card.questionId);
      assert.deepEqual((await check(id, original.card)).card, replacement.card);
      await fill(id, original.card, "银行", 409);
      assert.equal((await media(id, original.card.audioUrl)).status, 404);
      const saved = await db.learnRoundQuestion.findUniqueOrThrow({ where: { id: entry.id } });
      assert.equal(saved.questionId, replacement.card.questionId);
      assert.equal(saved.candidateIndex, entry.candidateIndex + 1);
      assert.equal(saved.retryState, entry.retryState);
      assert.equal(await progress(id), 0);
      await round(id, { action: "reveal", ...ref(replacement.card) });
      const done = await round(id, { action: "self-assess", ...ref(replacement.card), passed: true });
      assert.equal(done.phase, "complete");
      assert.equal(await progress(id), 1);
    }
  });

  await t.test("dual fill grades English before Chinese and resumes both original inputs", async () => {
    const dualMode = "audio-to-english-chinese-fill";
    await db.word.update({ where: { id: "private-word-id" }, data: { spelling: "Bank" } });
    await writeFile(assetPath, mp3);
    const first = async id => {
      await publish(id, [dualMode]);
      const { card } = await start(id);
      assert.equal(card.mode, dualMode);
      assert.deepEqual(Object.keys(card).sort(), ["audioUrl", "mode", "questionId", "submissionId"]);
      return card;
    };
    const submit = (id, card, answers, status) => round(id, { action: "fill-answer", ...ref(card), ...answers }, status);
    const retry = (id, card) => round(id, { action: "retry-grading", ...ref(card) });
    const answers = { answerEn: " Bank ", answerZh: "办理存贷款的金融机构" };
    let calls = 0;
    const grade = async () => {
      calls++;
      return { correct: false };
    };

    await withChineseGrader(grade, async () => {
      for (const [id, answerEn] of [["wrong-case", "bank"], ["wrong-spacing", "B ank"]]) {
        const card = await first(id);
        const wrong = await submit(id, card, { ...answers, answerEn });
        assert.equal(wrong.phase, "mistakes");
        assert.equal(wrong.answerFeedback.correct, false);
        assert.equal(await progress(id), 0);
        await submit(id, card, answers, 409);
      }
      assert.equal(calls, 0);
      const card = await first("wrong-meaning");
      await submit("wrong-meaning", card, { answerZh: answers.answerZh }, 400);
      await submit("wrong-meaning", card, { answerEn: answers.answerEn }, 400);
      assert.equal(calls, 0);
      const wrong = await submit("wrong-meaning", card, { ...answers, answerZh: "河岸" });
      assert.equal(wrong.phase, "mistakes");
      assert.equal(wrong.answerFeedback.correct, false);
      assert.equal(calls, 1);
    });

    t.mock.timers.setTime(Date.parse("2026-12-16T15:59:59Z"));
    const card = await first("dual-retry");
    assert.equal((await media("dual-retry", card.audioUrl)).status, 200);
    await withChineseGrader(async () => { throw new Error("grading unavailable"); }, async () => {
      assert.equal((await submit("dual-retry", card, answers)).card.pendingGrading.status, "retry");
    });
    const resumed = (await round("dual-retry")).card;
    assert.deepEqual(ref(resumed), ref(card));
    assert.deepEqual(resumed.pendingGrading, { ...answers, status: "retry" });
    await submit("dual-retry", card, { ...answers, answerEn: "Bank" }, 409);
    t.mock.timers.setTime(Date.parse("2026-12-16T16:00:01Z"));
    await withChineseGrader(async input => {
      assert.equal(input.word, "Bank");
      assert.equal(input.studentAnswerZh, answers.answerZh);
      return { correct: true };
    }, async () => {
      const done = await retry("dual-retry", card);
      assert.equal(done.phase, "complete");
      assert.equal(done.todayLearned, 1);
      assert.equal(await progress("dual-retry"), 1);
      const replay = await submit("dual-retry", card, answers);
      assert.equal(replay.phase, "replayed-answer");
      assert.equal(replay.result.firstLearnedAt, "2026-12-16T16:00:01.000Z");
      assert.equal(replay.result.dueOn, "2026-12-18");

      const where = { questionId: card.questionId };
      const saved = await db.studySubmission.findUniqueOrThrow({ where });
      assert.equal(saved.answer, '[" Bank ","办理存贷款的金融机构"]');
      // Seed the historical wire value independently of the current writer.
      await db.studySubmission.update({ where, data: { answer: '["  Bank  "," 办理存贷款的金融机构 "]' } });
      const historical = { answerEn: "  Bank  ", answerZh: " 办理存贷款的金融机构 " };
      assert.deepEqual(await submit("dual-retry", card, historical), replay);
      await submit("dual-retry", card, { ...historical, answerEn: historical.answerEn.trim() }, 409);
      await submit("dual-retry", card, { ...historical, answerZh: historical.answerZh.trim() }, 409);
      assert.equal(await progress("dual-retry"), 1);
    });

    const lost = await first("dual-lost-audio");
    await rm(assetPath);
    assert.equal((await check("dual-lost-audio", lost)).card.mode, "self-assessment");
  });
});
