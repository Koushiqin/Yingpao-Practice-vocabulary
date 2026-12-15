import { db } from "./db";
import { maxDailyGoal } from "./learning-contract";
import { learningDay } from "./learning-day";
import { inStudyTransaction, LearningError } from "./sessions";

export async function readDailyGoal(userId: string) {
  const settings = await db.studySettings.findUnique({
    where: { userId },
    select: { dailyGoal: true },
  });
  return settings?.dailyGoal ?? null;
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
