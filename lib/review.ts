import type { Prisma } from "@prisma/client";
import { db } from "./db";
import { learningDay } from "./learning-day";
import { shuffle } from "./shuffle";
import { nextPassedReview } from "./study-rules";

function dueFilter(userId: string, now: Date): Prisma.WordProgressWhereInput {
  return {
    userId,
    OR: [{ dueOn: { lte: learningDay(now) } }, { pendingRetest: true }],
  };
}

export async function countReviewedToday(tx: Prisma.TransactionClient, userId: string, now: Date) {
  const day = learningDay(now);
  const recent = await tx.studySubmission.findMany({
    where: {
      userId,
      correct: true,
      answeredAt: { gte: new Date(now.getTime() - 2 * 86_400_000) },
      question: { item: { session: { kind: "REVIEW" } } },
    },
    select: { answeredAt: true, question: { select: { item: { select: { wordId: true } } } } },
  });
  const words = new Set(
    recent.filter(({ answeredAt }) => learningDay(answeredAt) === day)
      .map(({ question }) => question.item.wordId),
  );
  return words.size;
}

export async function reviewSummary(userId: string, now = new Date()) {
  return db.$transaction(async (tx) => {
    const pending = await tx.wordProgress.count({ where: dueFilter(userId, now) });
    const todayReviewed = await countReviewedToday(tx, userId, now);
    return { pending, todayReviewed };
  });
}

export async function reviewCandidates(tx: Prisma.TransactionClient, userId: string, now: Date, groupSize: number) {
  const due = await tx.wordProgress.findMany({
    where: dueFilter(userId, now),
    orderBy: [{ dueOn: "asc" }, { wordId: "asc" }],
    take: groupSize + 1,
    select: { wordId: true, dueOn: true },
  });
  const selected = due.slice(0, groupSize);
  const cutoff = selected.at(-1);
  if (cutoff && due[groupSize]?.dueOn === cutoff.dueOn) {
    const firstTie = selected.findIndex(({ dueOn }) => dueOn === cutoff.dueOn);
    const tied = await tx.wordProgress.findMany({
      where: { AND: [dueFilter(userId, now), { dueOn: cutoff.dueOn }] },
      orderBy: { wordId: "asc" },
      select: { wordId: true, dueOn: true },
    });
    selected.splice(firstTie, groupSize - firstTie, ...shuffle(tied).slice(0, groupSize - firstTie));
  }
  return selected.map(({ wordId }) => ({ id: wordId }));
}

export async function reviewProgress(tx: Prisma.TransactionClient, userId: string, wordId: string, correct: boolean, now: Date) {
  const where = { userId_wordId: { userId, wordId } };
  if (!correct) {
    return tx.wordProgress.update({ where, data: { stage: 0, pendingRetest: true } });
  }

  const progress = await tx.wordProgress.findUniqueOrThrow({ where });
  return tx.wordProgress.update({
    where,
    data: nextPassedReview(progress, now),
  });
}
