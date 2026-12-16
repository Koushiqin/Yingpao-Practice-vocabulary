import type { Prisma } from "@prisma/client";
import { normalizeAssessmentMethods, type AssessmentMethod } from "./assessment-methods";
import type { AssessmentBuildContext } from "./assessment-materials";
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

type TeacherCard = {
  wordId: string;
  batches: Array<AssessmentBuildContext & { id: string; methods: AssessmentMethod[] | undefined }>;
};

export async function getTeacherCardsForNewGroup(
  tx: Prisma.TransactionClient, userId: string, now: Date,
): Promise<TeacherCard[]> {
  const day = learningDay(now, 0, shanghaiTimeZone);
  const tasks = await tx.teacherTask.findMany({
    where: { startDay: { lte: day }, recipients: { some: { userId } } },
    orderBy: teacherTaskOrder,
    select: { id: true, startDay: true, wordCount: true, plannedDays: true, assessmentMethods: true,
      choicePolicy: true, bookId: true, version: true },
  });

  const cards = new Map<string, TeacherCard>();
  function addBatch(batch: TeacherCard["batches"][number], words: Array<{ wordId: string }>) {
    for (const { wordId } of words) {
      const card = cards.get(wordId) ?? { wordId, batches: [] };
      card.batches.push(batch);
      cards.set(wordId, card);
    }
  }

  for (const task of tasks) {
    const methods = normalizeAssessmentMethods(task.assessmentMethods ?? undefined);
    const { choicePolicy, bookId, version } = task;
    const usesVersionedMeanings = methods?.some(method =>
      method === "english-to-chinese-fill" || method === "audio-to-chinese-fill" || method === "audio-to-english-chinese-fill");
    const source = choicePolicy === "fixed" || usesVersionedMeanings ? { bookId, version } : null;
    const existing = await tx.teacherTaskBatch.findFirst({
      where: { taskId: task.id, userId, ...blockingTeacherBatches(day) },
      orderBy: { day: "asc" },
      include: { words: pendingBatchWords },
    });
    if (existing) {
      addBatch({ id: existing.id, methods, choicePolicy, source }, existing.words);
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
    addBatch({ id: batch.id, methods, choicePolicy, source }, pending);
  }
  return [...cards.values()];
}

export async function recordTeacherPass(tx: Prisma.TransactionClient, input: {
  itemId: string;
  userId: string;
  answeredAt: Date;
  batchIds?: readonly string[];
}): Promise<boolean> {
  const { itemId, userId, answeredAt, batchIds } = input;
  const links = await tx.teacherStudyItemBatch.findMany({
    where: {
      itemId, batch: { userId }, item: { session: { userId, kind: "LEARN" } },
      ...(batchIds && { batchId: { in: [...batchIds] } }),
    },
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
