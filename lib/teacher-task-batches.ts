import type { Prisma } from "@prisma/client";
import { learningDay, shanghaiTimeZone } from "./learning-day";
import { taskQuotaOn } from "./teacher-task-range";

export const teacherTaskOrder = [
  { deadline: "asc" }, { publishedAt: "asc" }, { id: "asc" },
] satisfies Prisma.TeacherTaskOrderByWithRelationInput[];

const pendingBatchWords = {
  where: { pass: null },
  orderBy: { position: "asc" },
  select: { wordId: true },
} satisfies Prisma.TeacherTaskBatchWordFindManyArgs;

export function blockingTeacherBatches(today: string): Prisma.TeacherTaskBatchWhereInput {
  return { OR: [
    { day: today },
    { day: { lt: today }, words: { some: pendingBatchWords.where } },
  ] };
}

export async function getTeacherCardsForNewGroup(
  tx: Prisma.TransactionClient, userId: string, now: Date,
): Promise<Array<{ wordId: string; batchIds: string[] }>> {
  const day = learningDay(now, 0, shanghaiTimeZone);
  const tasks = await tx.teacherTask.findMany({
    where: { startDay: { lte: day }, recipients: { some: { userId } } },
    orderBy: teacherTaskOrder,
    select: { id: true, startDay: true, wordCount: true, plannedDays: true },
  });

  const cards = new Map<string, { wordId: string; batchIds: string[] }>();
  function addBatch(batchId: string, words: Array<{ wordId: string }>) {
    for (const { wordId } of words) {
      const card = cards.get(wordId);
      if (card) card.batchIds.push(batchId);
      else cards.set(wordId, { wordId, batchIds: [batchId] });
    }
  }

  for (const task of tasks) {
    const existing = await tx.teacherTaskBatch.findFirst({
      where: { taskId: task.id, userId, ...blockingTeacherBatches(day) },
      orderBy: { day: "asc" },
      include: { words: pendingBatchWords },
    });
    if (existing) {
      addBatch(existing.id, existing.words);
      continue;
    }
    const pending = await tx.teacherTaskWord.findMany({
      where: { taskId: task.id, passes: { none: { userId } } },
      orderBy: { position: "asc" }, take: taskQuotaOn(task, day),
      select: { wordId: true, position: true },
    });
    if (!pending.length) continue;
    const batch = await tx.teacherTaskBatch.create({
      data: { taskId: task.id, userId, day, words: { createMany: { data: pending } } },
      select: { id: true },
    });
    addBatch(batch.id, pending);
  }
  return [...cards.values()];
}

export async function recordTeacherPass(tx: Prisma.TransactionClient, input: {
  itemId: string;
  userId: string;
  answeredAt: Date;
}): Promise<boolean> {
  const { itemId, userId, answeredAt } = input;
  const links = await tx.teacherStudyItemBatch.findMany({
    where: { itemId, batch: { userId }, item: { session: { userId, kind: "LEARN" } } },
    select: { batchId: true, batch: { select: { taskId: true } }, item: { select: { wordId: true } } },
  });
  for (const { batchId, batch: { taskId }, item: { wordId } } of links) {
    const key = { taskId, userId, wordId };
    await tx.teacherTaskPass.upsert({
      where: { taskId_userId_wordId: key },
      create: { ...key, batchId, answeredAt },
      update: {},
    });
  }
  return links.length > 0;
}
