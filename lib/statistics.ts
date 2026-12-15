import type { Prisma } from "@prisma/client";
import { db } from "./db";
import { maxDailyGoal, type DailyLearningPlan } from "./learning-contract";
import { learningDay } from "./learning-day";
import { inStudyTransaction, LearningError } from "./sessions";
import { readTeacherDay } from "./teacher-tasks";

export async function readDailyGoal(userId: string, tx: Prisma.TransactionClient = db) {
  const settings = await tx.studySettings.findUnique({
    where: { userId },
    select: { dailyGoal: true },
  });
  return settings?.dailyGoal ?? null;
}

export function autonomousWordFilter(userId: string): Prisma.WordWhereInput {
  return {
    memberships: { some: { book: { enabled: { some: { userId } } } } },
    progress: { none: { userId } },
  };
}

export async function readAutonomousGoalProgress(tx: Prisma.TransactionClient, userId: string, now: Date) {
  const day = learningDay(now);
  const [autonomousGoal, answers] = await Promise.all([
    readDailyGoal(userId, tx),
    tx.studySubmission.findMany({
      where: {
        userId, correct: true, answeredAt: { gte: new Date(now.getTime() - 2 * 86_400_000), lte: now },
        question: { item: { session: { userId, kind: "LEARN" }, teacherBatches: { none: {} } } },
      },
      select: { answeredAt: true, question: { select: { item: { select: { wordId: true } } } } },
    }),
  ]);
  const words = new Set(answers.filter(({ answeredAt }) => learningDay(answeredAt) === day)
    .map(({ question }) => question.item.wordId));
  return { autonomousGoal, autonomousPassed: words.size };
}

export async function readDailyLearningPlan(
  tx: Prisma.TransactionClient, userId: string, now: Date,
): Promise<DailyLearningPlan> {
  const [teacher, goal, candidate] = await Promise.all([
    readTeacherDay(tx, userId, now),
    readAutonomousGoalProgress(tx, userId, now),
    tx.word.findFirst({ where: autonomousWordFilter(userId), select: { id: true } }),
  ]);
  const { autonomousGoal, autonomousPassed } = goal;
  let status: DailyLearningPlan["status"];
  if (teacher.hasPending) status = "pending";
  else if (autonomousGoal === null) status = teacher.hasPlan ? "complete" : "no-plan";
  else if (autonomousPassed >= autonomousGoal) status = "complete";
  else status = candidate ? "pending" : "insufficient";
  return { ...goal, status, canContinueAutonomous: autonomousGoal === null && !teacher.hasPending && Boolean(candidate) };
}

export function setDailyGoal(userId: string, goal: unknown) {
  if (typeof goal !== "number" || !Number.isInteger(goal) || goal < 1 || goal > maxDailyGoal) {
    throw new LearningError("每日新词目标须为有效的正整数。", 400);
  }
  return inStudyTransaction(userId, async (tx) => {
    const { dailyGoal } = await tx.studySettings.upsert({
      where: { userId },
      create: { userId, dailyGoal: goal },
      update: { dailyGoal: goal },
      select: { dailyGoal: true },
    });
    return { goal: dailyGoal };
  });
}

export async function countLearningStreak(userId: string, now: Date) {
  const [learned, reviewed] = await db.$transaction([
    db.wordProgress.findMany({
      where: { userId, firstLearnedAt: { lte: now } },
      select: { firstLearnedAt: true },
    }),
    db.studySubmission.findMany({
      where: {
        userId, correct: true, answeredAt: { lte: now },
        question: { item: { session: { kind: "REVIEW" } } },
      },
      select: { answeredAt: true },
    }),
  ]);
  const activeDays = new Set(learned.map(({ firstLearnedAt }) => learningDay(firstLearnedAt)));
  for (const { answeredAt } of reviewed) activeDays.add(learningDay(answeredAt));

  const start = activeDays.has(learningDay(now)) ? 0 : -1;
  let streak = 0;
  while (activeDays.has(learningDay(now, start - streak))) streak++;
  return streak;
}
