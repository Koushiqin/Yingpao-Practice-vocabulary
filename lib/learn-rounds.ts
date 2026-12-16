import type { LearnRound, Prisma } from "@prisma/client";
import { normalizeAssessmentMethods } from "./assessment-methods";
import { buildAssessmentQuestion } from "./assessment-questions";
import type { LearnRoundAction, LearnRoundResponse, LearnRoundState, RoundTestCard } from "./learn-rounds-contract";
import { countLearnedToday, newLearnItems, recordLearnItemPass, toAnswerResult, validateStudyAnswer } from "./learning";
import { questionContent, questionOptions, readOptions, revealedAnswer } from "./questions";
import { inStudyTransaction, LearningError, readStudyCapacities, refreshLearningMessage } from "./sessions";
import { shuffle } from "./shuffle";
import { readDailyLearningPlan } from "./statistics";
import { isCorrectStudyAnswer } from "./study-rules";

type Tx = Prisma.TransactionClient;

function conflict(): never {
  throw new LearningError(refreshLearningMessage);
}

async function membersFor(tx: Tx, { sessionId, round }: LearnRound) {
  const members = await tx.learnRoundMember.findMany({
    where: { sessionId, round },
    orderBy: { position: "asc" },
    include: {
      item: { select: {
        skipped: true, wordId: true, word: { select: { spelling: true } },
        assessments: { include: {
          questions: { where: { sessionId, round }, include: { question: { include: { submission: true } } } },
        } },
      } },
      question: { include: { submission: true } },
    },
  });
  // Task 01 has at most one assessment per word. Task 02 expands the test order.
  return members.map(member => {
    const assessment = member.item.assessments[0];
    const entry = assessment?.questions[0];
    return entry ? {
      ...member, assessment, question: entry.question, questionId: entry.questionId, testPosition: entry.position,
    } : { ...member, assessment };
  });
}

type RoundMember = Awaited<ReturnType<typeof membersFor>>[number];

function testOrder(members: RoundMember[]) {
  return members.filter(member => !member.item.skipped && member.testPosition !== null)
    .sort((a, b) => (a.testPosition ?? 0) - (b.testPosition ?? 0));
}

function wrongMembers(members: RoundMember[]) {
  return testOrder(members).filter(member => member.question?.submission?.correct === false);
}

async function progressCounts(tx: Tx, sessionId: string) {
  const groups = await tx.studyItem.groupBy({ by: ["completed"],
    where: { sessionId, skipped: false }, _count: { _all: true } });
  return {
    total: groups.reduce((total, group) => total + group._count._all, 0),
    completed: groups.find(group => group.completed)?._count._all ?? 0,
  };
}

async function readState(tx: Tx, userId: string, round: LearnRound, now: Date): Promise<LearnRoundState> {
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
    const index = order.findIndex(member => !member.question?.submission);
    const member = order[index];
    if (!member?.question) return conflict();
    const { item, question } = member;
    const options = readOptions(question.options);
    const identity = { wordId: item.wordId, spelling: item.word.spelling, questionId: question.id, submissionId: question.submissionId };
    const card: RoundTestCard = options.length
      ? { ...identity, mode: "choice", options }
      : { ...identity, mode: "self-assessment", ...(question.revealedAt ? revealedAnswer(question) : {}) };
    return { ...common, phase: "test", card, position: index + 1, roundTotal: order.length };
  }

  const available = members.filter(({ item }) => !item.skipped);
  const index = available.findIndex(({ itemId }) => itemId === round.cursorItemId);
  const member = available[index];
  if (!member) return conflict();
  const word = await tx.word.findUniqueOrThrow({
    where: { id: member.item.wordId }, include: { annotations: { orderBy: { start: "asc" } } },
  });
  const content = questionContent(word);
  return {
    ...common, phase: "study",
    card: {
      itemId: member.itemId, wordId: word.id, spelling: word.spelling,
      phoneticUk: word.phoneticUk || undefined, phoneticUs: word.phoneticUs || undefined,
      annotations: word.annotations.map(({ start, end, kind, explanation }) => ({ start, end, kind, explanation })),
      meaning: content.meaning, explanation: content.explanation,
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
  if (items.some(item => Array.isArray(item.assessments?.create) && item.assessments.create.length > 1)) {
    throw new LearningError("这组词包含多项考核，暂时无法开始学习。");
  }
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
  const order = shuffle(available);
  const words = await tx.word.findMany({ where: { id: { in: order.map(member => member.item.wordId) } } });
  const byId = new Map(words.map(word => [word.id, word]));
  for (const [testPosition, member] of order.entries()) {
    const word = byId.get(member.item.wordId)!;
    const methods = normalizeAssessmentMethods(member.assessment?.methods ?? undefined);
    const build = methods && await buildAssessmentQuestion(tx, userId, word, methods[0]);
    if (build?.kind === "unavailable") throw new LearningError("暂时无法出题，请稍后继续。");
    const question = await tx.studyQuestion.create({
      data: {
        itemId: member.itemId,
        ...(build?.data ?? { options: await questionOptions(tx, userId, word), ...questionContent(word) }),
      },
    });
    if (member.assessment) {
      await tx.learnRoundQuestion.create({ data: {
        sessionId: round.sessionId, round: round.round, position: testPosition,
        assessmentId: member.assessment.id, questionId: question.id,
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

type RoundNavigation = Extract<LearnRoundAction, { sessionId: string }>;
type RoundQuestionAction = Extract<LearnRoundAction, { questionId: string }>;

async function navigateRound(tx: Tx, userId: string, input: RoundNavigation, now: Date) {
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

async function actOnQuestion(tx: Tx, userId: string, input: RoundQuestionAction, now: Date): Promise<LearnRoundResponse> {
  const question = await tx.studyQuestion.findFirst({
    where: { id: input.questionId, submissionId: input.submissionId, item: { session: { userId, kind: "LEARN" } } },
    include: {
      item: { include: { session: { include: { roundState: true } }, word: { select: { meaningVersion: true } } } },
      submission: true,
    },
  });
  const round = question?.item.session.roundState;
  if (!question || !round) return conflict();
  const { item, submission } = question;
  const options = readOptions(question.options);
  if (submission) {
    const sameAnswer = submission.userId === userId && (
      input.action === "self-assess" && options.length === 0 && submission.answer === String(input.passed)
      || input.action === "answer" && options.length > 0 && submission.answer === input.answer
    );
    if (!sameAnswer) return conflict();
    const result = toAnswerResult(submission, question);
    const state = item.session.active ? await readState(tx, userId, round, now) : undefined;
    return { phase: "replayed-answer", result, ...(state ? { state } : {}) };
  }
  if (!item.session.active || round.phase !== "test" || item.completed || item.skipped
    || item.word.meaningVersion !== question.meaningVersion) {
    return conflict();
  }
  const members = await membersFor(tx, round);
  const current = testOrder(members).find(member => !member.question?.submission);
  if (current?.questionId !== question.id) return conflict();

  if (input.action === "reveal") {
    if (options.length) throw new LearningError("这道题需要选择释义。", 400);
    if (!question.revealedAt) {
      await tx.studyQuestion.update({ where: { id: question.id }, data: { revealedAt: now } });
    }
    return readState(tx, userId, round, now);
  }

  validateStudyAnswer(input, options, question.revealedAt);
  const correct = isCorrectStudyAnswer(input, question.meaning);
  const progress = correct ? await recordLearnItemPass(tx, userId, item, now) : null;
  if (correct && current.assessment) {
    await tx.studyAssessment.update({ where: { id: current.assessment.id }, data: { passedAt: now } });
  }
  if (correct) await tx.studyItem.update({ where: { id: item.id }, data: { completed: true } });
  const hasNext = testOrder(members).some(member => member.questionId !== question.id && !member.question?.submission);
  const phase = hasNext ? "test" : !correct || wrongMembers(members).length ? "mistakes" : "complete";
  const { completed } = await progressCounts(tx, round.sessionId);
  await tx.studySubmission.create({
    data: {
      userId, id: input.submissionId, questionId: question.id,
      answer: input.action === "answer" ? input.answer : String(input.passed),
      answeredAt: now, correct, firstLearnedAt: progress?.firstLearnedAt ?? null, dueOn: progress?.dueOn ?? null,
      todayLearned: await countLearnedToday(userId, tx, now), completed, finished: phase === "complete",
    },
  });
  return readState(tx, userId, await updateRound(tx, round, { phase }), now);
}

export function runLearnRound(userId: string, input: LearnRoundAction): Promise<LearnRoundResponse> {
  return inStudyTransaction(userId, (tx, now) => {
    if ("sessionId" in input) return navigateRound(tx, userId, input, now);
    if ("questionId" in input) return actOnQuestion(tx, userId, input, now);
    return resume(tx, userId, now, input.action === "continue-autonomous");
  });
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
