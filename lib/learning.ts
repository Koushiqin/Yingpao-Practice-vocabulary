import { randomInt } from "node:crypto";
import type { Prisma, StudySubmission } from "@prisma/client";
import { db } from "./db";
import { demoUserId } from "./demo-account";
import type { AnswerInput, AnswerResult, LearningState } from "./learning-contract";
import { learningDay } from "./learning-day";

const groupSize = 20;
const dayInMs = 86_400_000;

export class LearningError extends Error {
  constructor(message: string, readonly status = 409) {
    super(message);
  }
}

function inLearningTransaction<T>(work: (tx: Prisma.TransactionClient, now: Date) => Promise<T>) {
  return db.$transaction(async (tx) => {
    // Acquire SQLite's write lock before reading a group or submission. A second
    // tab then reads the committed result instead of upgrading a stale read.
    const count = await tx.$executeRaw`UPDATE "User" SET "displayName" = "displayName" WHERE "id" = ${demoUserId}`;
    if (count === 0) throw new LearningError("请先初始化演示数据。", 503);
    return work(tx, new Date());
  });
}

export async function countLearnedToday(tx: Prisma.TransactionClient = db, now = new Date()) {
  const day = learningDay(now);
  const recent = await tx.wordProgress.findMany({
    where: { userId: demoUserId, firstLearnedAt: { gte: new Date(now.getTime() - 2 * dayInMs), lte: now } },
    select: { firstLearnedAt: true },
  });
  return recent.filter(({ firstLearnedAt }) => learningDay(firstLearnedAt) === day).length;
}

function shuffle<T>(items: T[]) {
  for (let index = items.length - 1; index > 0; index--) {
    const other = randomInt(index + 1);
    [items[index], items[other]] = [items[other], items[index]];
  }
  return items;
}

async function activeSession(tx: Prisma.TransactionClient) {
  const active = await tx.studySession.findFirst({ where: { userId: demoUserId, kind: "LEARN", active: true } });
  if (active) return active;

  const words = await tx.word.findMany({
    where: {
      memberships: { some: { book: { kind: "SYSTEM", enabled: { some: { userId: demoUserId } } } } },
      progress: { none: { userId: demoUserId } },
    },
    select: { id: true },
  });
  if (words.length === 0) return null;

  const items = shuffle(words).slice(0, groupSize).map(({ id }, position) => ({ wordId: id, position }));
  return tx.studySession.create({
    data: { userId: demoUserId, kind: "LEARN", items: { create: items } },
  });
}

function currentItem(tx: Prisma.TransactionClient, sessionId: string) {
  return tx.studyItem.findFirst({
    where: { sessionId, completed: false },
    orderBy: { position: "asc" },
    include: { word: { include: { annotations: { orderBy: { start: "asc" } } } } },
  });
}

function readOptions(value: Prisma.JsonValue): string[] {
  if (Array.isArray(value) && value.every((option) => typeof option === "string")) return value;
  throw new Error("Invalid stored learning question options");
}

export function startLearning(): Promise<LearningState> {
  return inLearningTransaction(async (tx, now) => {
    const session = await activeSession(tx);
    const todayLearned = await countLearnedToday(tx, now);
    if (!session) return { sessionId: null, total: 0, completed: 0, todayLearned, card: null };

    const item = await currentItem(tx, session.id);
    if (!item) throw new LearningError("学习组已结束，请重新开始。");
    const { word } = item;
    let question = await tx.studyQuestion.findFirst({
      where: { itemId: item.id, meaningVersion: word.meaningVersion, submission: null },
    });
    if (!question) {
      const knownMeanings = await tx.word.findMany({
        where: {
          meaning: { not: word.meaning },
          memberships: { some: { book: { kind: "SYSTEM" } } },
        },
        distinct: ["meaning"],
        select: { meaning: true },
      });
      const alternatives = shuffle(knownMeanings).slice(0, 3).map(({ meaning }) => meaning);
      if (alternatives.length === 0) throw new LearningError("当前词条的释义选项不足。");
      question = await tx.studyQuestion.create({
        data: {
          itemId: item.id,
          options: shuffle([word.meaning, ...alternatives]),
          meaning: word.meaning,
          meaningVersion: word.meaningVersion,
        },
      });
    }
    const total = await tx.studyItem.count({ where: { sessionId: session.id } });
    const completed = await tx.studyItem.count({ where: { sessionId: session.id, completed: true } });
    return {
      sessionId: session.id,
      total,
      completed,
      todayLearned,
      card: {
        wordId: word.id,
        spelling: word.spelling,
        meaning: question.meaning,
        annotations: word.annotations.map(({ start, end, kind, explanation }) => ({ start, end, kind, explanation })),
        questionId: question.id,
        submissionId: question.submissionId,
        options: readOptions(question.options),
      },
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

export function submitLearningAnswer(input: AnswerInput): Promise<AnswerResult> {
  return inLearningTransaction(async (tx, now) => {
    const saved = await tx.studySubmission.findUnique({
      where: { userId_id: { userId: demoUserId, id: input.submissionId } },
      include: { question: { select: { meaning: true } } },
    });
    if (saved) {
      if (saved.questionId !== input.questionId || saved.answer !== input.answer) {
        throw new LearningError("这次提交已保存，请刷新查看当前题目。");
      }
      return toAnswerResult(saved, saved.question.meaning);
    }

    const question = await tx.studyQuestion.findUnique({
      where: { id: input.questionId },
      include: { item: { include: { session: true, word: true } } },
    });
    if (!question || question.submissionId !== input.submissionId) {
      throw new LearningError("题目已失效，请刷新。");
    }
    const { item } = question;
    if (item.session.userId !== demoUserId || item.session.kind !== "LEARN" || !item.session.active || item.completed) {
      throw new LearningError("题目已失效，请刷新。");
    }
    if (question.meaningVersion !== item.word.meaningVersion || question.meaning !== item.word.meaning) {
      throw new LearningError("词义已更新，请重新作答。");
    }
    const pending = await currentItem(tx, item.sessionId);
    if (pending?.id !== item.id) throw new LearningError("题目已失效，请刷新。");
    if (!readOptions(question.options).includes(input.answer)) {
      throw new LearningError("请选择题目中的释义。", 400);
    }

    const correct = question.meaning === input.answer;
    let progress: { firstLearnedAt: Date; dueOn: string | null } | null = null;
    if (correct) {
      progress = await tx.wordProgress.upsert({
        where: { userId_wordId: { userId: demoUserId, wordId: item.wordId } },
        create: { userId: demoUserId, wordId: item.wordId, firstLearnedAt: now, dueOn: learningDay(now, 1) },
        update: {},
      });
      await tx.studyItem.update({ where: { id: item.id }, data: { completed: true } });
    } else {
      const tail = await tx.studyItem.aggregate({ where: { sessionId: item.sessionId }, _max: { position: true } });
      await tx.studyItem.update({
        where: { id: item.id },
        data: { position: (tail._max.position ?? item.position) + 1 },
      });
    }
    const completed = await tx.studyItem.count({ where: { sessionId: item.sessionId, completed: true } });
    const total = await tx.studyItem.count({ where: { sessionId: item.sessionId } });
    const finished = completed === total;
    if (finished) await tx.studySession.update({ where: { id: item.sessionId }, data: { active: null } });

    const submission = await tx.studySubmission.create({
      data: {
        userId: demoUserId,
        id: input.submissionId,
        questionId: question.id,
        answer: input.answer,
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
