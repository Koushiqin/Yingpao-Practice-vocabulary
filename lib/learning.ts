import type { Prisma, StudyKind, StudySubmission } from "@prisma/client";
import { db } from "./db";
import { demoUserId } from "./demo-account";
import type { AnswerInput, AnswerResult, LearningState, QuestionRef, StudyCard } from "./learning-contract";
import { learningDay } from "./learning-day";
import { questionOptions, readOptions } from "./questions";
import { countReviewedToday, reviewCandidates, reviewProgress } from "./review";
import { inStudyTransaction, LearningError, readStudyCapacities } from "./sessions";
import { shuffle } from "./shuffle";

const dayInMs = 86_400_000;

export async function countLearnedToday(tx: Prisma.TransactionClient = db, now = new Date()) {
  const day = learningDay(now);
  const recent = await tx.wordProgress.findMany({
    where: { userId: demoUserId, firstLearnedAt: { gte: new Date(now.getTime() - 2 * dayInMs), lte: now } },
    select: { firstLearnedAt: true },
  });
  return recent.filter(({ firstLearnedAt }) => learningDay(firstLearnedAt) === day).length;
}

async function activeSession(tx: Prisma.TransactionClient, kind: StudyKind, now: Date) {
  const active = await tx.studySession.findFirst({ where: { userId: demoUserId, kind, active: true } });
  if (active) return active;

  const { learnCapacity, reviewCapacity } = await readStudyCapacities(tx);
  const words = kind === "REVIEW" ? await reviewCandidates(tx, now, reviewCapacity) : shuffle(await tx.word.findMany({
    where: {
      memberships: { some: { book: { enabled: { some: { userId: demoUserId } } } } },
      progress: { none: { userId: demoUserId } },
    },
    select: { id: true },
  })).slice(0, learnCapacity);
  if (words.length === 0) return null;

  const items = words.map(({ id }, position) => ({ wordId: id, position }));
  return tx.studySession.create({
    data: { userId: demoUserId, kind, items: { create: items } },
  });
}

function currentItem(tx: Prisma.TransactionClient, sessionId: string) {
  return tx.studyItem.findFirst({
    where: { sessionId, completed: false, skipped: false },
    orderBy: { position: "asc" },
    include: { word: { include: { annotations: { orderBy: { start: "asc" } } } } },
  });
}

export function startLearning(kind: StudyKind = "LEARN"): Promise<LearningState> {
  return inStudyTransaction(async (tx, now) => {
    const session = await activeSession(tx, kind, now);
    const todayLearned = await countLearnedToday(tx, now);
    if (!session) {
      const empty = { sessionId: null, total: 0, completed: 0, todayLearned, card: null };
      if (kind === "LEARN") return empty;
      return { ...empty, reviewComplete: (await countReviewedToday(tx, now)) > 0 };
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
          options: await questionOptions(tx, word),
          meaning: word.meaning,
          meaningVersion: word.meaningVersion,
        },
      });
    }
    const total = await tx.studyItem.count({ where: { sessionId: session.id, skipped: false } });
    const completed = await tx.studyItem.count({ where: { sessionId: session.id, completed: true } });
    const base = {
      wordId: word.id,
      spelling: word.spelling,
      annotations: word.annotations.map(({ start, end, kind, explanation }) => ({ start, end, kind, explanation })),
      questionId: question.id,
      submissionId: question.submissionId,
    };
    const options = readOptions(question.options);
    const card: StudyCard = options.length
      ? { ...base, mode: "choice", meaning: question.meaning, options }
      : { ...base, mode: "self-assessment", meaning: question.revealedAt ? question.meaning : null, options: [] };
    return {
      sessionId: session.id,
      total,
      completed,
      todayLearned,
      card,
    };
  });
}

function toAnswerResult(submission: StudySubmission, meaning: string): AnswerResult {
  return {
    correct: submission.correct,
    meaning,
    firstLearnedAt: submission.firstLearnedAt?.toISOString() ?? null,
    dueOn: submission.dueOn,
    todayLearned: submission.todayLearned,
    completed: submission.completed,
    finished: submission.finished,
  };
}

async function pendingQuestion(tx: Prisma.TransactionClient, input: QuestionRef, kind: StudyKind) {
  const question = await tx.studyQuestion.findUnique({
    where: { id: input.questionId },
    include: { item: { include: { session: true, word: true } }, submission: { select: { id: true } } },
  });
  if (!question || question.submissionId !== input.submissionId || question.submission) {
    throw new LearningError("题目已失效，请刷新。");
  }
  const { item } = question;
  if (item.session.userId !== demoUserId || item.session.kind !== kind || !item.session.active || item.completed || item.skipped) {
    throw new LearningError("题目已失效，请刷新。");
  }
  if (question.meaningVersion !== item.word.meaningVersion || question.meaning !== item.word.meaning) {
    throw new LearningError("词义已更新，请重新作答。");
  }
  const pending = await currentItem(tx, item.sessionId);
  if (pending?.id !== item.id) throw new LearningError("题目已失效，请刷新。");
  return question;
}

export function revealLearningAnswer(input: QuestionRef, kind: StudyKind) {
  return inStudyTransaction(async (tx, now) => {
    const question = await pendingQuestion(tx, input, kind);
    if (readOptions(question.options).length > 0) throw new LearningError("这道题需要选择释义。", 400);
    if (!question.revealedAt) {
      await tx.studyQuestion.update({ where: { id: question.id }, data: { revealedAt: now } });
    }
    return { meaning: question.meaning };
  });
}

export function submitLearningAnswer(input: AnswerInput, kind: StudyKind = "LEARN"): Promise<AnswerResult> {
  return inStudyTransaction(async (tx, now) => {
    const answer = input.action === "answer" ? input.answer : String(input.passed);
    const saved = await tx.studySubmission.findUnique({
      where: { userId_id: { userId: demoUserId, id: input.submissionId } },
      include: { question: { select: {
        meaning: true, options: true, item: { select: { session: { select: { kind: true } } } },
      } } },
    });
    if (saved) {
      const sameMode = (readOptions(saved.question.options).length === 0) === (input.action === "self-assess");
      if (!sameMode || saved.questionId !== input.questionId || saved.answer !== answer || saved.question.item.session.kind !== kind) {
        throw new LearningError("这次提交已保存，请刷新查看当前题目。");
      }
      return toAnswerResult(saved, saved.question.meaning);
    }

    const question = await pendingQuestion(tx, input, kind);
    const { item } = question;
    const options = readOptions(question.options);
    if (input.action === "self-assess") {
      if (options.length > 0) throw new LearningError("这道题需要选择释义。", 400);
      if (!question.revealedAt) throw new LearningError("请先揭晓释义。");
    } else if (!options.includes(answer)) {
      throw new LearningError("请选择题目中的释义。", 400);
    }

    const correct = input.action === "self-assess" ? input.passed : question.meaning === answer;
    let progress: { firstLearnedAt: Date; dueOn: string | null } | null = null;
    if (kind === "REVIEW") {
      progress = await reviewProgress(tx, item.wordId, correct, now);
    } else if (correct) {
      progress = await tx.wordProgress.upsert({
        where: { userId_wordId: { userId: demoUserId, wordId: item.wordId } },
        create: { userId: demoUserId, wordId: item.wordId, firstLearnedAt: now, dueOn: learningDay(now, 1) },
        update: {},
      });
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
        userId: demoUserId,
        id: input.submissionId,
        questionId: question.id,
        answer,
        answeredAt: now,
        correct,
        firstLearnedAt: progress?.firstLearnedAt ?? null,
        dueOn: progress?.dueOn ?? null,
        todayLearned: await countLearnedToday(tx, now),
        completed,
        finished,
      },
    });
    return toAnswerResult(submission, question.meaning);
  });
}
