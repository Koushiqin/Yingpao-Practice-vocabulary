import type { Prisma, StudyKind, StudySubmission } from "@prisma/client";
import { db } from "./db";
import type { AnswerInput, AnswerResult, LearningState, QuestionRef, StudyCard } from "./learning-contract";
import { learningDay } from "./learning-day";
import { primaryMeaning, questionContent, questionOptions, readOptions, revealedAnswer } from "./questions";
import { countReviewedToday, resetReviewAfterTeacherPass, reviewCandidates, reviewProgress } from "./review";
import { inStudyTransaction, LearningError, readStudyCapacities, refreshLearningMessage } from "./sessions";
import { autonomousWordFilter, readAutonomousGoalProgress, readDailyLearningPlan } from "./statistics";
import { isCorrectStudyAnswer, sampleNewWords } from "./study-rules";
import { getTeacherCardsForNewGroup, recordTeacherPass } from "./teacher-task-batches";
import { readTeacherDay } from "./teacher-tasks";

const dayInMs = 86_400_000;

export async function countLearnedToday(userId: string, tx: Prisma.TransactionClient = db, now = new Date()) {
  const day = learningDay(now);
  const recent = await tx.wordProgress.findMany({
    where: { userId, firstLearnedAt: { gte: new Date(now.getTime() - 2 * dayInMs), lte: now } },
    select: { firstLearnedAt: true },
  });
  return recent.filter(({ firstLearnedAt }) => learningDay(firstLearnedAt) === day).length;
}

export async function newWordCandidates(
  tx: Prisma.TransactionClient, userId: string, learnCapacity: number, excluded: string[] = [],
) {
  return sampleNewWords(await tx.word.findMany({
    where: { ...autonomousWordFilter(userId), ...(excluded.length && { id: { notIn: excluded } }) },
    select: { id: true },
  }), learnCapacity);
}

export async function newLearnItems(
  tx: Prisma.TransactionClient, userId: string, now: Date, capacity: number,
  mode: "planned" | "autonomous" | "unplanned" = process.env.VOCAB_IDENTITY_MODE === "demo" ? "unplanned" : "planned",
): Promise<Prisma.StudyItemUncheckedCreateWithoutSessionInput[]> {
  const teacher = await getTeacherCardsForNewGroup(tx, userId, now);
  const selected = teacher.slice(0, capacity);
  const configured = selected.some(({ batches }) => batches.some(({ methods }) => methods !== undefined));
  const items: Prisma.StudyItemUncheckedCreateWithoutSessionInput[] = selected.map(({ wordId, batches }, position) => ({
    wordId, position, teacherBatches: { createMany: { data: batches.map(({ id: batchId }) => ({ batchId })) } },
    ...(configured && { assessments: { create: [...Map.groupBy(batches, ({ methods, choicePolicy, source }) =>
      JSON.stringify([methods, choicePolicy, source])).values()]
      .map(group => {
        const { methods, choicePolicy, source } = group[0];
        return {
          methods, choicePolicy, materialBookId: source?.bookId, materialVersion: source?.version,
          batches: { createMany: { data: group.map(({ id: batchId }) => ({ batchId })) } },
        };
      }) } }),
  }));
  const space = capacity - items.length;
  if (!space) return items;

  const { autonomousGoal, autonomousPassed } = await readAutonomousGoalProgress(tx, userId, now);
  let limit = autonomousGoal === null ? 0 : Math.min(space, autonomousGoal - autonomousPassed);
  if (!items.length && autonomousGoal === null) {
    if (mode === "autonomous" || (mode === "unplanned" && !(await readTeacherDay(tx, userId, now)).hasPlan)) {
      limit = space;
    }
  }
  if (limit <= 0) return items;
  const autonomous = await newWordCandidates(tx, userId, limit, items.map(({ wordId }) => wordId));
  return [...items, ...autonomous.map(({ id: wordId }, index) => ({ wordId, position: items.length + index }))];
}

async function activeSession(tx: Prisma.TransactionClient, userId: string, kind: StudyKind, now: Date, expectedSessionId?: string) {
  const active = await tx.studySession.findFirst({
    where: { userId, kind, active: true },
    include: { roundState: { select: { sessionId: true } } },
  });
  if (kind === "LEARN" && active?.roundState && expectedSessionId === undefined && await tx.studyAssessment.findFirst({
    where: { item: { sessionId: active.id } }, select: { id: true },
  })) {
    throw new LearningError(refreshLearningMessage, 409, "rounds-required");
  }
  if (active?.roundState || (expectedSessionId !== undefined && active?.id !== expectedSessionId)) {
    throw new LearningError(refreshLearningMessage);
  }
  if (active) return active;

  const { learnCapacity, reviewCapacity } = await readStudyCapacities(userId, tx);
  const items = kind === "REVIEW"
    ? (await reviewCandidates(tx, userId, now, reviewCapacity)).map(({ id: wordId }, position) => ({ wordId, position }))
    : await newLearnItems(tx, userId, now, learnCapacity);
  if (!items.length) return null;
  if (items.some(item => "assessments" in item && item.assessments)) {
    throw new LearningError(refreshLearningMessage, 409, "rounds-required");
  }
  return tx.studySession.create({
    data: { userId, kind, items: { create: items } },
  });
}

function currentItem(tx: Prisma.TransactionClient, sessionId: string) {
  return tx.studyItem.findFirst({
    where: { sessionId, completed: false, skipped: false },
    orderBy: { position: "asc" },
    include: { word: { include: { annotations: { orderBy: { start: "asc" } } } } },
  });
}

export function startLearning(userId: string, kind: StudyKind = "LEARN", expectedSessionId?: string): Promise<LearningState> {
  return inStudyTransaction(userId, async (tx, now) => {
    const session = await activeSession(tx, userId, kind, now, expectedSessionId);
    const todayLearned = await countLearnedToday(userId, tx, now);
    if (!session) {
      const empty = { sessionId: null, total: 0, completed: 0, todayLearned, card: null };
      if (kind === "LEARN") {
        if (process.env.VOCAB_IDENTITY_MODE === "demo") return empty;
        return { ...empty, dailyPlan: await readDailyLearningPlan(tx, userId, now) };
      }
      return { ...empty, reviewComplete: (await countReviewedToday(tx, userId, now)) > 0 };
    }

    const item = await currentItem(tx, session.id);
    if (!item) throw new LearningError("学习组已结束，请重新开始。");
    const { word } = item;
    let question = await tx.studyQuestion.findFirst({
      where: { itemId: item.id, meaningVersion: word.meaningVersion, submission: null },
    });
    if (!question) {
      question = await tx.studyQuestion.create({
        data: {
          itemId: item.id,
          options: await questionOptions(tx, userId, word),
          ...questionContent(word),
        },
      });
    }
    const total = await tx.studyItem.count({ where: { sessionId: session.id, skipped: false } });
    const completed = await tx.studyItem.count({ where: { sessionId: session.id, completed: true } });
    const base = {
      wordId: word.id,
      spelling: word.spelling,
      ...(word.phoneticUk ? { phoneticUk: word.phoneticUk } : {}),
      ...(word.phoneticUs ? { phoneticUs: word.phoneticUs } : {}),
      annotations: word.annotations.map(({ start, end, kind, explanation }) => ({ start, end, kind, explanation })),
      questionId: question.id,
      submissionId: question.submissionId,
    };
    const options = readOptions(question.options);
    const card: StudyCard = options.length
      ? { ...base, mode: "choice", meaning: question.meaning, options }
      : { ...base, mode: "self-assessment", ...(question.revealedAt ? revealedAnswer(question) : { meaning: null }), options: [] };
    return {
      sessionId: session.id,
      total,
      completed,
      todayLearned,
      card,
    };
  });
}

export function toAnswerResult(submission: StudySubmission, question: Parameters<typeof revealedAnswer>[0]): AnswerResult {
  return {
    correct: submission.correct,
    ...revealedAnswer(question),
    firstLearnedAt: submission.firstLearnedAt?.toISOString() ?? null,
    dueOn: submission.dueOn,
    todayLearned: submission.todayLearned,
    completed: submission.completed,
    finished: submission.finished,
  };
}

async function pendingQuestion(tx: Prisma.TransactionClient, userId: string, input: QuestionRef, kind: StudyKind) {
  const question = await tx.studyQuestion.findUnique({
    where: { id: input.questionId },
    include: { item: { include: { session: { include: { roundState: true } }, word: true } },
      submission: { select: { id: true } } },
  });
  if (question?.item.session.userId === userId && question.item.session.roundState) {
    throw new LearningError(refreshLearningMessage);
  }
  if (!question || question.submissionId !== input.submissionId || question.submission) {
    throw new LearningError("题目已失效，请刷新。");
  }
  const { item } = question;
  if (item.session.userId !== userId || item.session.kind !== kind || !item.session.active || item.completed || item.skipped) {
    throw new LearningError("题目已失效，请刷新。");
  }
  if (question.meaningVersion !== item.word.meaningVersion
    || question.meaning !== (question.explanation === null ? item.word.meaning : primaryMeaning(item.word))) {
    throw new LearningError("词义已更新，请重新作答。");
  }
  const pending = await currentItem(tx, item.sessionId);
  if (pending?.id !== item.id) throw new LearningError("题目已失效，请刷新。");
  return question;
}

export function revealLearningAnswer(userId: string, input: QuestionRef, kind: StudyKind) {
  return inStudyTransaction(userId, async (tx, now) => {
    const question = await pendingQuestion(tx, userId, input, kind);
    if (readOptions(question.options).length > 0) throw new LearningError("这道题需要选择释义。", 400);
    if (!question.revealedAt) {
      await tx.studyQuestion.update({ where: { id: question.id }, data: { revealedAt: now } });
    }
    return revealedAnswer(question);
  });
}

export function validateStudyAnswer(input: AnswerInput, options: string[], revealedAt: Date | null) {
  if (input.action === "self-assess") {
    if (options.length > 0) throw new LearningError("这道题需要选择释义。", 400);
    if (!revealedAt) throw new LearningError("请先揭晓释义。");
  } else if (!options.includes(input.answer)) {
    throw new LearningError("请选择题目中的释义。", 400);
  }
}

export function recordNewWordPass(tx: Prisma.TransactionClient, userId: string, wordId: string, now: Date) {
  return tx.wordProgress.upsert({
    where: { userId_wordId: { userId, wordId } },
    create: { userId, wordId, firstLearnedAt: now, dueOn: learningDay(now, 1) },
    update: {},
  });
}

export async function recordLearnItemPass(
  tx: Prisma.TransactionClient, userId: string, item: { id: string; wordId: string }, now: Date,
) {
  if (!await recordTeacherPass(tx, { itemId: item.id, userId, answeredAt: now })) {
    return recordNewWordPass(tx, userId, item.wordId, now);
  }
  await resetReviewAfterTeacherPass(tx, userId, item.wordId, now);
  return tx.wordProgress.findUniqueOrThrow({ where: { userId_wordId: { userId, wordId: item.wordId } } });
}

export function submitLearningAnswer(userId: string, input: AnswerInput, kind: StudyKind = "LEARN"): Promise<AnswerResult> {
  return inStudyTransaction(userId, async (tx, now) => {
    const answer = input.action === "answer" ? input.answer : String(input.passed);
    const saved = await tx.studySubmission.findUnique({
      where: { userId_id: { userId, id: input.submissionId } },
      include: { question: { select: {
        meaning: true, explanation: true, options: true, item: { select: { session: {
          select: { kind: true, userId: true, roundState: { select: { sessionId: true } } },
        } } },
      } } },
    });
    if (saved) {
      const { session } = saved.question.item;
      if (session.userId === userId && session.roundState) throw new LearningError(refreshLearningMessage);
      const sameMode = (readOptions(saved.question.options).length === 0) === (input.action === "self-assess");
      if (!sameMode || saved.questionId !== input.questionId || saved.answer !== answer
        || session.kind !== kind || session.userId !== userId) {
        throw new LearningError("这次提交已保存，请刷新查看当前题目。");
      }
      return toAnswerResult(saved, saved.question);
    }

    const question = await pendingQuestion(tx, userId, input, kind);
    const { item } = question;
    validateStudyAnswer(input, readOptions(question.options), question.revealedAt);

    const correct = isCorrectStudyAnswer(input, question.meaning);
    let progress: { firstLearnedAt: Date; dueOn: string | null } | null = null;
    if (kind === "REVIEW") {
      progress = await reviewProgress(tx, userId, item.wordId, correct, now);
    } else if (correct) {
      progress = await recordLearnItemPass(tx, userId, item, now);
    }
    if (correct) {
      await tx.studyItem.update({ where: { id: item.id }, data: { completed: true } });
    } else {
      const tail = await tx.studyItem.aggregate({ where: { sessionId: item.sessionId }, _max: { position: true } });
      await tx.studyItem.update({
        where: { id: item.id },
        data: { position: (tail._max.position ?? item.position) + 1 },
      });
    }
    const completed = await tx.studyItem.count({ where: { sessionId: item.sessionId, completed: true } });
    const total = await tx.studyItem.count({ where: { sessionId: item.sessionId, skipped: false } });
    const finished = completed === total;
    if (finished) await tx.studySession.update({ where: { id: item.sessionId }, data: { active: null } });

    const submission = await tx.studySubmission.create({
      data: {
        userId,
        id: input.submissionId,
        questionId: question.id,
        answer,
        answeredAt: now,
        correct,
        firstLearnedAt: progress?.firstLearnedAt ?? null,
        dueOn: progress?.dueOn ?? null,
        todayLearned: await countLearnedToday(userId, tx, now),
        completed,
        finished,
      },
    });
    return toAnswerResult(submission, question);
  });
}
