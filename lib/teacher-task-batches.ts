import type { Prisma } from "@prisma/client";
import { learningDay } from "./learning-day";
import { taskSchedule } from "./teacher-task-range";

const pendingBatchWords = {
  where: { pass: null },
  orderBy: { position: "asc" },
  select: { wordId: true },
} satisfies Prisma.TeacherTaskBatchWordFindManyArgs;

export async function getTeacherCardsForNewGroup(
  tx: Prisma.TransactionClient, userId: string, now: Date,
): Promise<Array<{ wordId: string; batchIds: string[] }>> {
  const day = learningDay(now, 0, "Asia/Shanghai");
  const tasks = await tx.teacherTask.findMany({
    where: { startDay: { lte: day }, recipients: { some: { userId } } },
    orderBy: [{ deadline: "asc" }, { publishedAt: "asc" }, { id: "asc" }],
    select: { id: true, startDay: true, deadline: true, wordCount: true, plannedDays: true },
  });

  for (const task of tasks) {
    const existing = await tx.teacherTaskBatch.findFirst({
      where: {
        taskId: task.id, userId, day: { lte: day },
        OR: [{ day }, { words: { some: { pass: null } } }],
      },
      orderBy: { day: "asc" },
      include: { words: pendingBatchWords },
    });
    if (existing) {
      if (existing.words.length) return existing.words.map(({ wordId }) => ({ wordId, batchIds: [existing.id] }));
      continue;
    }
    if (day > task.deadline) continue;
    const dayIndex = (Date.parse(day) - Date.parse(task.startDay)) / 86_400_000;
    const quota = taskSchedule(task.startDay, task.wordCount, task.plannedDays).quotas[dayIndex];
    const pending = await tx.teacherTaskWord.findMany({
      where: { taskId: task.id, passes: { none: { userId } } },
      orderBy: { position: "asc" }, take: quota,
      select: { wordId: true, position: true },
    });
    if (!pending.length) continue;
    const batch = await tx.teacherTaskBatch.create({
      data: { taskId: task.id, userId, day, words: { createMany: { data: pending } } },
      select: { id: true },
    });
    return pending.map(({ wordId }) => ({ wordId, batchIds: [batch.id] }));
  }
  return [];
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
