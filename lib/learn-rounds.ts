import { randomUUID } from "node:crypto";
import type { LearnRound, LearnRoundQuestion, Prisma, StudySubmission } from "@prisma/client";
import { assessmentAudioUrl, readAssessmentAudio, type AssessmentAudioScope } from "./assessment-audio";
import { gradeChinese, type ChineseGradeInput, type ChineseGradeResult } from "./assessment-grading";
import { isAssessmentMethod, normalizeAssessmentMethods } from "./assessment-methods";
import { assessmentCandidates, buildAssessmentQuestion, isTemporaryQuestionError, storedAssessmentQuestionHandler } from "./assessment-questions";
import { db } from "./db";
import { fillAnswerMaxLength, type CheckQuestionAudio, type LearnRoundAction, type LearnRoundResponse, type LearnRoundState, type QuestionRecovery, type RoundAnswerFeedback, type RoundTestCard } from "./learn-rounds-contract";
import { countLearnedToday, newLearnItems, recordLearnItemPass, recordNewWordPass, toAnswerResult } from "./learning";
import { questionContent, questionOptions, revealedAnswer } from "./questions";
import { inStudyTransaction, LearningError, readStudyCapacities, refreshLearningMessage } from "./sessions";
import { shuffle } from "./shuffle";
import { readDailyLearningPlan } from "./statistics";
import { resetReviewAfterTeacherPass } from "./review";
import { recordTeacherPass } from "./teacher-task-batches";

type Tx = Prisma.TransactionClient;

// Keep the generation cursor across transactions without serializing it on ordinary responses.
const pendingCandidate = Symbol("pending candidate");
type CandidateContext = { [pendingCandidate]?: { recovery: QuestionRecovery; hasConfiguredCandidate: boolean } };

function conflict(): never {
  throw new LearningError(refreshLearningMessage);
}

function membersFor(tx: Tx, { sessionId, round }: LearnRound) {
  return tx.learnRoundMember.findMany({
    where: { sessionId, round },
    orderBy: { position: "asc" },
    include: {
      item: { select: {
        skipped: true, wordId: true, word: { select: { spelling: true } },
        assessments: { include: {
          batches: { select: { batchId: true } },
          questions: { where: { sessionId, round }, include: { question: { include: { submission: true, pendingGrading: true } } } },
        } },
      } },
      question: { include: { submission: true, pendingGrading: true } },
    },
  });
}

type RoundMember = Awaited<ReturnType<typeof membersFor>>[number];
type Assessment = RoundMember["item"]["assessments"][number];
type TestEntry = {
  itemId: string;
  item: RoundMember["item"];
  position: number;
  questionId: string | null;
  question: RoundMember["question"];
  assessment: Assessment | null;
  roundQuestion?: LearnRoundQuestion;
};

function testOrder(members: RoundMember[]) {
  return members.filter(({ item }) => !item.skipped).flatMap((member): TestEntry[] => {
    const { item, itemId, testPosition, questionId, question } = member;
    if (item.assessments.length) {
      return item.assessments.flatMap(assessment => assessment.questions.map(entry => ({
        item, itemId, assessment, position: entry.position, questionId: entry.questionId, question: entry.question,
        roundQuestion: entry,
      })));
    }
    return testPosition === null ? [] : [{ item, itemId, position: testPosition, questionId, question, assessment: null }];
  }).sort((a, b) => a.position - b.position);
}

function currentTestEntry(order: TestEntry[]): { entry: TestEntry; index: number } | null {
  const index = order.findIndex(entry => !entry.question?.submission);
  return index < 0 ? null : { entry: order[index], index };
}

function wrongMembers(members: RoundMember[]) {
  const wrong = testOrder(members).filter(entry => entry.question?.submission?.correct === false);
  return [...Map.groupBy(wrong, entry => entry.itemId).values()].map(([first]) => first);
}

async function progressCounts(tx: Tx, sessionId: string) {
  const groups = await tx.studyItem.groupBy({ by: ["completed"],
    where: { sessionId, skipped: false }, _count: { _all: true } });
  return {
    total: groups.reduce((total, group) => total + group._count._all, 0),
    completed: groups.find(group => group.completed)?._count._all ?? 0,
  };
}

async function readState(tx: Tx, userId: string, round: LearnRound, now: Date): Promise<LearnRoundState & CandidateContext> {
  const members = await membersFor(tx, round);
  const common = {
    sessionId: round.sessionId, round: round.round, revision: round.revision,
    ...await progressCounts(tx, round.sessionId), todayLearned: await countLearnedToday(userId, tx, now),
    dailyPlan: await readDailyLearningPlan(tx, userId, now),
  };
  if (round.phase === "complete") return { ...common, phase: "complete" };
  if (round.phase === "mistakes") {
    return { ...common, phase: "mistakes", mistakes: wrongMembers(members).map(({ item, question }) => ({
      wordId: item.wordId, spelling: item.word.spelling, ...revealedAnswer(question!),
    })) };
  }
  if (round.phase === "test") {
    const order = testOrder(members);
    const current = currentTestEntry(order);
    if (!current) return conflict();
    const { entry: member, index } = current;
    if (!member.question) {
      const pending = member.roundQuestion;
      if (!pending || !Array.isArray(pending.candidateOrder) || pending.candidateIndex === null) return conflict();
      return {
        ...common, phase: "question-unavailable", position: index + 1, roundTotal: order.length,
        roundQuestionId: pending.id, canRetry: pending.questionPause === "retry" && pending.retryState === "unused",
        [pendingCandidate]: {
          recovery: {
            sessionId: round.sessionId, round: round.round, revision: round.revision, roundQuestionId: pending.id,
            candidateIndex: pending.candidateIndex, questionPause: pending.questionPause, retryState: pending.retryState,
          },
          hasConfiguredCandidate: pending.candidateIndex < pending.candidateOrder.length,
        },
      };
    }
    const { item, question } = member;
    const identity = { wordId: item.wordId, spelling: item.word.spelling, questionId: question.id, submissionId: question.submissionId };
    const handler = storedAssessmentQuestionHandler(question);
    let card: RoundTestCard;
    if (handler.kind === "fill" && question.pendingGrading) {
      const { answerZh, answerEn, failure, claimExpiresAt } = question.pendingGrading;
      const status = failure || claimExpiresAt <= now ? "retry" : "grading";
      card = { ...handler.card(identity, question), pendingGrading: {
        status, answerZh,
        ...(answerEn !== null && { answerEn }),
      } };
    } else {
      card = handler.card(identity, question);
    }
    return { ...common, phase: "test", card, position: index + 1, roundTotal: order.length };
  }

  const available = members.filter(({ item }) => !item.skipped);
  const index = available.findIndex(({ itemId }) => itemId === round.cursorItemId);
  const member = available[index];
  if (!member) return conflict();
  const word = await tx.word.findUniqueOrThrow({
    where: { id: member.item.wordId }, include: { annotations: { orderBy: { start: "asc" } },
      assessmentAudio: { select: { id: true } } },
  });
  const content = questionContent(word);
  return {
    ...common, phase: "study",
    card: {
      itemId: member.itemId, wordId: word.id, spelling: word.spelling,
      phoneticUk: word.phoneticUk || undefined, phoneticUs: word.phoneticUs || undefined,
      annotations: word.annotations.map(({ start, end, kind, explanation }) => ({ start, end, kind, explanation })),
      meaning: content.meaning, explanation: content.explanation,
      ...(word.assessmentAudio && { audioUrl: assessmentAudioUrl("study", member.itemId) }),
    },
    previousItemId: available[index - 1]?.itemId ?? null, nextItemId: available[index + 1]?.itemId ?? null,
    canStartTest: available.every(({ visited }) => visited), position: index + 1, roundTotal: available.length,
  };
}

async function addMembers(tx: Tx, sessionId: string, round: number, itemIds: string[]) {
  await tx.learnRoundMember.createMany({
    data: itemIds.map((itemId, position) => ({ sessionId, round, itemId, position, visited: position === 0 })),
  });
}

async function createRoundGroup(tx: Tx, userId: string, now: Date, autonomous = false) {
  const { learnCapacity } = await readStudyCapacities(userId, tx);
  const items = await newLearnItems(tx, userId, now, learnCapacity, autonomous ? "autonomous" : undefined);
  if (!items.length) return null;
  const session = await tx.studySession.create({
    data: { userId, kind: "LEARN", items: { create: items } },
    include: { items: { orderBy: { position: "asc" }, select: { id: true } } },
  });
  const itemIds = session.items.map(({ id }) => id);
  const round = await tx.learnRound.create({ data: { sessionId: session.id, cursorItemId: itemIds[0] } });
  await addMembers(tx, session.id, round.round, itemIds);
  return round;
}

async function emptyState(tx: Tx, userId: string, now: Date): Promise<LearnRoundState> {
  return { phase: "empty", dailyPlan: await readDailyLearningPlan(tx, userId, now) };
}

async function resume(tx: Tx, userId: string, now: Date, autonomous = false): Promise<LearnRoundState> {
  const current = await tx.studySession.findFirst({
    where: { userId, kind: "LEARN", active: true }, include: { roundState: true },
  });
  if (current && !current.roundState) return { phase: "legacy", sessionId: current.id };
  const round = current?.roundState ?? await createRoundGroup(tx, userId, now, autonomous);
  return round ? readState(tx, userId, round, now) : emptyState(tx, userId, now);
}

function updateRound(tx: Tx, round: LearnRound, changes: Prisma.LearnRoundUpdateInput) {
  return tx.learnRound.update({
    where: { sessionId: round.sessionId }, data: { ...changes, revision: { increment: 1 } },
  });
}

async function startTest(tx: Tx, userId: string, round: LearnRound, members: RoundMember[]) {
  const available = members.filter(({ item }) => !item.skipped);
  if (round.phase !== "study" || !available.length || available.some(({ visited }) => !visited)) return conflict();
  const order = shuffle(available.flatMap(member => {
    const assessments: Array<Assessment | null> = member.item.assessments.length
      ? member.item.assessments.filter(assessment => !assessment.passedAt) : [null];
    return assessments.map(assessment => ({
      member, assessment, methods: normalizeAssessmentMethods(assessment?.methods ?? undefined),
    }));
  }));
  const legacyWords = order.filter(entry => !entry.methods).map(({ member }) => member.item.wordId);
  const words = legacyWords.length ? await tx.word.findMany({ where: { id: { in: legacyWords } } }) : [];
  const byId = new Map(words.map(word => [word.id, word]));
  for (const [testPosition, { member, assessment, methods }] of order.entries()) {
    if (assessment && methods) {
      await tx.learnRoundQuestion.create({ data: {
        sessionId: round.sessionId, round: round.round, position: testPosition,
        assessmentId: assessment.id, candidateOrder: assessmentCandidates(methods), candidateIndex: 0,
      } });
      continue;
    }
    const word = byId.get(member.item.wordId)!;
    const question = await tx.studyQuestion.create({
      data: { itemId: member.itemId, options: await questionOptions(tx, userId, word), ...questionContent(word) },
    });
    if (assessment) {
      await tx.learnRoundQuestion.create({ data: {
        sessionId: round.sessionId, round: round.round, position: testPosition,
        assessmentId: assessment.id, questionId: question.id,
      } });
      continue;
    }
    await tx.learnRoundMember.update({
      where: { sessionId_round_itemId: { sessionId: round.sessionId, round: round.round, itemId: member.itemId } },
      data: { questionId: question.id, testPosition },
    });
  }
  return updateRound(tx, round, { phase: "test", cursorItemId: null });
}

async function nextGroup(tx: Tx, userId: string, round: LearnRound, active: boolean, now: Date, autonomous: boolean): Promise<LearnRoundState> {
  if (round.phase !== "complete") return conflict();
  if (round.advanced) {
    if (!round.successorSessionId) return emptyState(tx, userId, now);
    const successor = await tx.learnRound.findFirst({
      where: { sessionId: round.successorSessionId, session: { userId, kind: "LEARN", active: true } },
    });
    return successor ? readState(tx, userId, successor, now) : conflict();
  }
  if (!active) return conflict();
  await tx.studySession.update({ where: { id: round.sessionId }, data: { active: null } });
  const successor = await createRoundGroup(tx, userId, now, autonomous);
  // Keep the completed cursor valid so a retry can read the committed outcome.
  await tx.learnRound.update({ where: { sessionId: round.sessionId },
    data: { advanced: true, successorSessionId: successor?.sessionId ?? null } });
  return successor ? readState(tx, userId, successor, now) : emptyState(tx, userId, now);
}

type RoundNavigation = Exclude<Extract<LearnRoundAction, { sessionId: string }>, { action: "recover-question" }>;
type RoundQuestionAction = Exclude<Extract<LearnRoundAction, { questionId: string }>, CheckQuestionAudio>;
type GradeClaim = { phase: "grading-claimed"; claimId: string; gradingInput: ChineseGradeInput };
type GradeCompletion = { claimId: string; result: ChineseGradeResult };
const gradingLeaseMs = 30_000;
type RetryAction = Extract<LearnRoundAction, { action: "retry-question" }>;
type PendingQuestion = Extract<LearnRoundState, { phase: "question-unavailable" }> & CandidateContext;

function answerFeedback(
  submission: StudySubmission,
  source: { sessionId: string; round: number; position: number | null } | null,
): RoundAnswerFeedback | undefined {
  if (!source || source.position === null) return;
  return {
    questionId: submission.questionId, submissionId: submission.id, correct: submission.correct,
    sessionId: source.sessionId, round: source.round, position: submission.roundPosition ?? source.position + 1,
  };
}

async function retryQuestion(tx: Tx, userId: string, input: RetryAction, now: Date): Promise<LearnRoundResponse> {
  const entry = await tx.learnRoundQuestion.findFirst({
    where: {
      id: input.roundQuestionId, sessionId: input.sessionId, round: input.round,
      state: { session: { userId, kind: "LEARN" } },
      assessment: { item: { sessionId: input.sessionId } },
    },
    include: { state: { include: { session: true } }, question: { include: { submission: true } } },
  });
  if (!entry?.candidateOrder || input.revision > entry.state.revision) return conflict();
  const { question, state } = entry;
  if (question?.submission) {
    const result = toAnswerResult(question.submission, question);
    return {
      phase: "replayed-answer", result, answerFeedback: answerFeedback(question.submission, entry),
      ...(state.session.active && { state: await readState(tx, userId, state, now) }),
    };
  }
  if (!state.session.active || state.round !== input.round || state.phase !== "test") return conflict();
  const current = currentTestEntry(testOrder(await membersFor(tx, state)))?.entry;
  if (current?.roundQuestion?.id !== entry.id) return conflict();
  if (question || entry.retryState !== "unused") return readState(tx, userId, state, now);
  if (input.revision !== state.revision || entry.questionPause !== "retry") return conflict();
  const claimed = await tx.learnRoundQuestion.updateMany({
    where: { id: entry.id, questionId: null, questionPause: "retry", retryState: "unused" },
    data: { questionPause: null, retryState: "claimed" },
  });
  if (claimed.count !== 1) return conflict();
  return readState(tx, userId, state, now);
}

async function advanceQuestionCandidate(tx: Tx, entry: LearnRoundQuestion, exhausted: boolean, temporary: boolean) {
  const pause = exhausted ? "later" : temporary && entry.retryState === "unused" ? "retry" : null;
  await tx.learnRoundQuestion.updateMany({
    where: {
      id: entry.id, questionId: null, candidateIndex: entry.candidateIndex,
      retryState: entry.retryState, questionPause: entry.questionPause,
      assessment: { item: { skipped: false } },
      state: { round: entry.round, phase: "test", session: { active: true } },
    },
    data: {
      questionPause: pause,
      ...(pause === null && { candidateIndex: { increment: 1 } }),
      ...(entry.retryState === "claimed" && { retryState: "finished" }),
    },
  });
}

function recoverPendingQuestion(userId: string, expected: QuestionRecovery): Promise<LearnRoundState> {
  return inStudyTransaction(userId, async (tx, now) => {
    const round = await tx.learnRound.findFirst({
      where: { sessionId: expected.sessionId, session: { userId, kind: "LEARN", active: true } },
    });
    if (!round) throw new LearningError(refreshLearningMessage, 409, "question-recovery-expired");
    const state = await readState(tx, userId, round, now);
    const candidate = state[pendingCandidate];
    if (state.phase !== "question-unavailable" || !candidate?.hasConfiguredCandidate) return state;
    const current = candidate.recovery;
    if (current.roundQuestionId !== expected.roundQuestionId || current.round !== expected.round
      || current.revision !== expected.revision || current.candidateIndex !== expected.candidateIndex
      || current.questionPause !== expected.questionPause || current.retryState !== expected.retryState
      || current.questionPause !== null || current.retryState !== "unused") return state;

    const paused = await tx.learnRoundQuestion.updateMany({
      where: {
        id: current.roundQuestionId, questionId: null, candidateIndex: current.candidateIndex,
        retryState: "unused", questionPause: null,
        state: { phase: "test", round: current.round, revision: current.revision },
      },
      data: { questionPause: "retry" },
    });
    return paused.count === 1 ? { ...state, canRetry: true } : readState(tx, userId, round, now);
  });
}

function unreadableQuestion(state: PendingQuestion, recovery: QuestionRecovery): LearnRoundState {
  return { ...state, canRetry: false, questionRecovery: recovery };
}

async function generatePendingQuestion(userId: string, pending: PendingQuestion, resumeLater: boolean): Promise<LearnRoundState> {
  let confirmed = pending;
  for (;;) {
    let attempt: { entry: LearnRoundQuestion; exhausted: boolean } | undefined;
    try {
      const result = await inStudyTransaction(userId, async (tx, now) => {
        const round = await tx.learnRound.findFirst({
          where: { sessionId: pending.sessionId, session: { userId, active: true } },
        });
        if (!round) return conflict();
        const view = await readState(tx, userId, round, now);
        if (view.phase !== "question-unavailable" || view.roundQuestionId !== pending.roundQuestionId) return view;
        confirmed = view;
        const entry = await tx.learnRoundQuestion.findUniqueOrThrow({
          where: { id: pending.roundQuestionId }, include: { assessment: { include: { item: true } } },
        });
        if (entry.questionPause === "retry" || (entry.questionPause === "later" && !resumeLater)) return view;
        // The saved order is already normalized. Do not sort it again on recovery.
        const order = entry.candidateOrder;
        const index = entry.candidateIndex;
        if (!Array.isArray(order) || index === null || index < 0 || index > order.length) return conflict();
        const exhausted = index === order.length;
        const method = exhausted ? "self-assessment" : order[index];
        if (!isAssessmentMethod(method)) return conflict();
        attempt = { entry, exhausted };
        const { item, choicePolicy, materialBookId, materialVersion } = entry.assessment;
        const word = await tx.word.findUniqueOrThrow({ where: { id: item.wordId } });
        const source = materialBookId && materialVersion ? { bookId: materialBookId, version: materialVersion } : null;
        const build = await buildAssessmentQuestion(tx, userId, word, method, { choicePolicy, source });
        if (build.kind === "unavailable") {
          await advanceQuestionCandidate(tx, entry, exhausted, false);
          return exhausted ? readState(tx, userId, round, now) : null;
        }
        const question = await tx.studyQuestion.create({ data: {
          itemId: item.id, ...build.data, assessmentMethod: method, assessmentFallback: exhausted,
        } });
        await tx.learnRoundQuestion.update({ where: { id: entry.id }, data: {
          questionId: question.id, questionPause: null,
          ...(entry.retryState === "claimed" && { retryState: "finished" }),
        } });
        return readState(tx, userId, round, now);
      });
      if (result) return result;
    } catch (error) {
      if (!isTemporaryQuestionError(error)) throw error;
      const recovery = confirmed[pendingCandidate]?.recovery;
      try {
        if (attempt) {
          const { entry, exhausted } = attempt;
          // A failed write rolls back both the card and its link. Record the attempt in a fresh transaction.
          await inStudyTransaction(userId, tx => advanceQuestionCandidate(tx, entry, exhausted, true));
          if (exhausted) resumeLater = false;
        } else {
          if (!recovery) throw error;
          return await recoverPendingQuestion(userId, recovery);
        }
      } catch (recoveryError) {
        if (!recovery || !isTemporaryQuestionError(recoveryError)) throw recoveryError;
        return unreadableQuestion(confirmed, recovery);
      }
    }
  }
}

async function navigateRound(tx: Tx, userId: string, input: RoundNavigation, now: Date) {
  if (input.action === "retry-question") return retryQuestion(tx, userId, input, now);
  const session = await tx.studySession.findFirst({
    where: { userId, kind: "LEARN", id: input.sessionId }, include: { roundState: true },
  });
  const round = session?.roundState;
  if (!round || round.round !== input.round || round.revision !== input.revision) return conflict();
  if (input.action === "next-group" || input.action === "continue-autonomous") {
    return nextGroup(tx, userId, round, session.active === true, now, input.action === "continue-autonomous");
  }
  if (!session.active) return conflict();
  const members = await membersFor(tx, round);
  if (input.action === "start-test") return readState(tx, userId, await startTest(tx, userId, round, members), now);
  if (input.action === "visit") {
    if (round.phase !== "study") return conflict();
    const member = members.find(member => member.itemId === input.itemId && !member.item.skipped);
    if (!member) return conflict();
    await tx.learnRoundMember.update({
      where: { sessionId_round_itemId: { sessionId: round.sessionId, round: round.round, itemId: member.itemId } },
      data: { visited: true },
    });
    return readState(tx, userId, await updateRound(tx, round, { cursorItemId: member.itemId }), now);
  }
  if (round.phase !== "mistakes") return conflict();
  const itemIds = wrongMembers(members).map(({ itemId }) => itemId);
  if (!itemIds.length) return conflict();
  const next = await updateRound(tx, round, { round: { increment: 1 }, phase: "study", cursorItemId: itemIds[0] });
  await addMembers(tx, round.sessionId, next.round, itemIds);
  return readState(tx, userId, next, now);
}

function readFillSnapshot(value: Prisma.JsonValue): Omit<ChineseGradeInput, "studentAnswerZh"> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { word, acceptedMeaningsZh } = value;
  if (typeof word !== "string" || !Array.isArray(acceptedMeaningsZh)
    || !acceptedMeaningsZh.every(entry => typeof entry === "string")) return null;
  return { word, acceptedMeaningsZh };
}

export function roundAudioAsset(userId: string, scope: AssessmentAudioScope, ref: string) {
  return db.$transaction(async tx => {
    const round = await tx.learnRound.findFirst({ where: { session: { userId, active: true, kind: "LEARN" } } });
    if (!round) return null;
    if (scope === "study") {
      if (round.phase !== "study" || round.cursorItemId !== ref) return null;
      const item = await tx.studyItem.findFirst({
        where: { id: ref, sessionId: round.sessionId, skipped: false },
        select: { word: { select: { assessmentAudio: { select: { id: true } } } } },
      });
      return item?.word.assessmentAudio?.id ?? null;
    }
    if (round.phase !== "test") return null;
    const current = currentTestEntry(testOrder(await membersFor(tx, round)))?.entry;
    const question = current?.question;
    if (question?.id !== ref || !question.audioAssetId) return null;
    const asset = await tx.assessmentAudioAsset.findUnique({ where: { id: question.audioAssetId }, select: { id: true } });
    return asset?.id ?? null;
  });
}

async function checkQuestionAudio(userId: string, input: CheckQuestionAudio): Promise<LearnRoundState & CandidateContext> {
  const where = {
    id: input.questionId, submissionId: input.submissionId, item: { session: { userId, kind: "LEARN" as const, active: true } },
  };
  const original = await db.studyQuestion.findFirst({ where, select: { audioAssetId: true } });
  if (!original?.audioAssetId) return conflict();
  const asset = await db.assessmentAudioAsset.findUnique({ where: { id: original.audioAssetId }, select: { id: true } });
  const audio = asset ? await readAssessmentAudio(asset.id) : { kind: "missing" };
  return inStudyTransaction(userId, async (tx, now) => {
    const question = await tx.studyQuestion.findFirst({
      where, include: { item: { include: { session: { include: { roundState: true } } } } },
    });
    const round = question?.item.session.roundState;
    if (!question || !round) return conflict();
    if (audio.kind !== "missing" || round.phase !== "test" || question.audioAssetId !== original.audioAssetId) {
      return readState(tx, userId, round, now);
    }
    const current = currentTestEntry(testOrder(await membersFor(tx, round)))?.entry;
    const entry = current?.roundQuestion;
    if (current?.question?.id === question.id && !current.question.pendingGrading
      && entry && entry.candidateIndex !== null) {
      await tx.learnRoundQuestion.update({
        where: { id: entry.id },
        data: { questionId: null, candidateIndex: { increment: 1 } },
      });
      return readState(tx, userId, await updateRound(tx, round, {}), now);
    }
    return readState(tx, userId, round, now);
  });
}

function encodeDualFillAnswer(answerEn: string, answerZh: string): string {
  return JSON.stringify([answerEn, answerZh]);
}

async function actOnQuestion(
  tx: Tx, userId: string, input: RoundQuestionAction, now: Date, grading?: GradeCompletion,
): Promise<(LearnRoundResponse & CandidateContext) | GradeClaim> {
  const question = await tx.studyQuestion.findFirst({
    where: { id: input.questionId, submissionId: input.submissionId, item: { session: { userId, kind: "LEARN" } } },
    include: {
      item: { include: {
        session: { include: { roundState: true } }, word: { select: { meaningVersion: true } },
        _count: { select: { teacherBatches: true } },
      } },
      submission: true,
      pendingGrading: true,
      roundQuestion: { select: { sessionId: true, round: true, position: true } },
      roundMember: { select: { sessionId: true, round: true, testPosition: true } },
    },
  });
  const round = question?.item.session.roundState;
  if (!question || !round) return conflict();
  const { item, submission, roundMember, pendingGrading } = question;
  const origin = question.roundQuestion ?? roundMember;
  const answeredQuestion = origin ? {
    questionId: question.id, submissionId: question.submissionId, sessionId: origin.sessionId, round: origin.round,
  } : undefined;
  const source = question.roundQuestion ?? (item._count.teacherBatches && roundMember
    ? { ...roundMember, position: roundMember.testPosition }
    : null);
  const handler = storedAssessmentQuestionHandler(question);
  const fillAction = input.action === "fill-answer" || input.action === "retry-grading";
  const storedFill = handler.kind === "fill";
  const dualFill = storedFill && handler.requiresEnglish;
  if (fillAction && !storedFill) return conflict();
  if (storedFill && !fillAction) throw new LearningError("这道题需要填写中文释义。", 400);
  if (input.action === "fill-answer") {
    if (input.answerZh.length > fillAnswerMaxLength || (input.answerEn?.length ?? 0) > fillAnswerMaxLength) {
      throw new LearningError(`每栏最多输入 ${fillAnswerMaxLength} 个字符。`, 400);
    }
    if (dualFill && (!input.answerEn?.trim() || !input.answerZh.trim())) {
      throw new LearningError("请填写英文拼写和中文释义。", 400);
    }
    if (!dualFill && (input.answerEn !== undefined || !input.answerZh.trim())) {
      throw new LearningError("这道题只需要填写中文释义。", 400);
    }
  }
  if (submission) {
    const sameAnswer = storedFill
      ? input.action === "retry-grading"
        || (input.action === "fill-answer" && (dualFill
          ? input.answerEn !== undefined && encodeDualFillAnswer(input.answerEn, input.answerZh) === submission.answer
          : input.answerZh === submission.answer))
      : !fillAction && input.action !== "reveal" && handler.matchesSubmission(input, submission.answer);
    if (submission.userId !== userId || !sameAnswer) {
      return conflict();
    }
    const result = toAnswerResult(submission, question);
    const state = item.session.active ? await readState(tx, userId, round, now) : undefined;
    return { phase: "replayed-answer", result, state, answeredQuestion, answerFeedback: answerFeedback(submission, source) };
  }
  if (!item.session.active || round.phase !== "test" || item.completed || item.skipped
    || (!question.assessmentFixedChoice && !storedFill && item.word.meaningVersion !== question.meaningVersion)) {
    return conflict();
  }
  const members = await membersFor(tx, round);
  const order = testOrder(members);
  const selected = currentTestEntry(order);
  if (selected?.entry.questionId !== question.id) return conflict();
  const { entry: current, index: currentIndex } = selected;

  let correct: boolean;
  let answer: string;
  if (storedFill) {
    const snapshot = readFillSnapshot(question.fillSnapshot);
    if (!snapshot) return conflict();
    if (input.action === "fill-answer" && pendingGrading
      && (pendingGrading.answerZh !== input.answerZh || pendingGrading.answerEn !== (input.answerEn ?? null))) return conflict();
    const answerZh = input.action === "fill-answer" ? input.answerZh : pendingGrading?.answerZh;
    const answerEn = input.action === "fill-answer" ? input.answerEn : pendingGrading?.answerEn;
    if (answerZh === undefined) return conflict();
    if (dualFill) {
      if (!answerEn) return conflict();
      answer = encodeDualFillAnswer(answerEn, answerZh);
    } else {
      answer = answerZh;
    }
    if (grading) {
      if (pendingGrading?.claimId !== grading.claimId) return readState(tx, userId, round, now);
      if (grading.result.kind !== "graded") {
        await tx.pendingAssessmentGrading.update({
          where: { questionId: question.id }, data: { failure: grading.result.kind },
        });
        return readState(tx, userId, round, now);
      }
      correct = grading.result.correct;
      await tx.pendingAssessmentGrading.delete({ where: { questionId: question.id } });
    } else if (pendingGrading && (input.action === "fill-answer"
      || (!pendingGrading.failure && pendingGrading.claimExpiresAt > now))) {
      return readState(tx, userId, round, now);
    } else if (dualFill && answerEn?.trim() !== snapshot.word) {
      correct = false;
    } else if (!pendingGrading && snapshot.acceptedMeaningsZh.includes(answerZh.trim())) {
      correct = true;
    } else {
      const claimId = randomUUID();
      const lease = { claimId, claimExpiresAt: new Date(now.getTime() + gradingLeaseMs), failure: null };
      await tx.pendingAssessmentGrading.upsert({
        where: { questionId: question.id },
        create: { questionId: question.id, answerZh, answerEn, ...lease },
        update: lease,
      });
      return { phase: "grading-claimed", claimId, gradingInput: { ...snapshot, studentAnswerZh: answerZh } };
    }
  } else if (input.action === "reveal") {
    handler.validateReveal(question);
    if (!question.revealedAt) {
      await tx.studyQuestion.update({ where: { id: question.id }, data: { revealedAt: now } });
    }
    return readState(tx, userId, round, now);
  } else if (!fillAction) {
    correct = handler.judge(input, question);
    answer = input.action === "answer" ? input.answer : String(input.passed);
  } else {
    return conflict();
  }
  let progress: { firstLearnedAt: Date; dueOn: string | null } | null = null;
  if (correct) {
    const assessment = current.assessment;
    if (assessment) {
      await tx.studyAssessment.update({ where: { id: assessment.id }, data: { passedAt: now } });
      await recordTeacherPass(tx, {
        itemId: item.id, userId, answeredAt: now, batchIds: assessment.batches.map(({ batchId }) => batchId),
      });
      if (current.item.assessments.every(entry => entry.id === assessment.id || entry.passedAt)) {
        await resetReviewAfterTeacherPass(tx, userId, item.wordId, now);
        progress = await tx.wordProgress.findUniqueOrThrow({ where: { userId_wordId: { userId, wordId: item.wordId } } });
      }
    } else {
      progress = item._count.teacherBatches ? await recordLearnItemPass(tx, userId, item, now)
        : await recordNewWordPass(tx, userId, item.wordId, now);
    }
    if (progress) await tx.studyItem.update({ where: { id: item.id }, data: { completed: true } });
  }
  const hasNext = order.some(entry => entry.questionId !== question.id && !entry.question?.submission);
  const phase = hasNext ? "test" : !correct || wrongMembers(members).length ? "mistakes" : "complete";
  const { completed } = await progressCounts(tx, round.sessionId);
  const saved = await tx.studySubmission.create({
    data: {
      userId, id: input.submissionId, questionId: question.id,
      answer,
      answeredAt: now, correct, firstLearnedAt: progress?.firstLearnedAt ?? null, dueOn: progress?.dueOn ?? null,
      roundPosition: currentIndex + 1,
      todayLearned: await countLearnedToday(userId, tx, now), completed, finished: phase === "complete",
    },
  });
  const state = await readState(tx, userId, await updateRound(tx, round, { phase }), now);
  return { ...state, answeredQuestion, answerFeedback: answerFeedback(saved, source) };
}

export async function runLearnRound(userId: string, input: LearnRoundAction): Promise<LearnRoundResponse> {
  if (input.action === "recover-question") return recoverPendingQuestion(userId, input);
  let state: (LearnRoundResponse & CandidateContext) | GradeClaim =
    input.action === "check-question-audio" ? await checkQuestionAudio(userId, input)
    : await inStudyTransaction<(LearnRoundResponse & CandidateContext) | GradeClaim>(userId, (tx, now) => {
      if ("sessionId" in input) return navigateRound(tx, userId, input, now);
      if ("questionId" in input) return actOnQuestion(tx, userId, input, now);
      return resume(tx, userId, now, input.action === "continue-autonomous");
    });
  if (state.phase === "grading-claimed" && "questionId" in input && input.action !== "check-question-audio") {
    const { claimId, gradingInput } = state;
    const result = await gradeChinese(gradingInput);
    state = await inStudyTransaction(userId, (tx, now) => actOnQuestion(tx, userId, input, now, { claimId, result }));
  }
  if (state.phase === "grading-claimed") return conflict();
  // Persist the round order or previous answer before generating the next question.
  if (state.phase !== "question-unavailable" || state.canRetry) return state;
  const next = await generatePendingQuestion(userId, state, input.action === "resume");
  return { ...next, answeredQuestion: state.answeredQuestion, answerFeedback: state.answerFeedback };
}

export async function updateRoundAfterRemoval(tx: Tx, round: LearnRound) {
  const members = await membersFor(tx, round);
  if (round.phase === "study") {
    const before = members.findIndex(member => member.itemId === round.cursorItemId);
    if (members[before] && !members[before].item.skipped) {
      await updateRound(tx, round, {});
      return;
    }
    const replacement = members.slice(before + 1).find(({ item }) => !item.skipped)
      ?? members.slice(0, Math.max(before, 0)).findLast(({ item }) => !item.skipped);
    if (replacement) {
      await tx.learnRoundMember.update({
        where: { sessionId_round_itemId: { sessionId: round.sessionId, round: round.round, itemId: replacement.itemId } },
        data: { visited: true },
      });
      await updateRound(tx, round, { cursorItemId: replacement.itemId });
    } else {
      await updateRound(tx, round, { phase: "complete", cursorItemId: null });
    }
    return;
  }
  const hasTest = round.phase === "test" && testOrder(members).some(member => !member.question?.submission);
  const phase = hasTest ? "test" : wrongMembers(members).length ? "mistakes" : "complete";
  await updateRound(tx, round, { phase });
}
