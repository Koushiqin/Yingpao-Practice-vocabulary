import type { Prisma, StudyKind } from "@prisma/client";
import { db } from "./db";
import { demoUserId } from "./demo-account";
import { studyCapacityRange } from "./learning-contract";

const defaultCapacities = { learnCapacity: 20, reviewCapacity: 30 };
const capacityFields = { learnCapacity: true, reviewCapacity: true } as const;

export class LearningError extends Error {
  constructor(message: string, readonly status = 409) {
    super(message);
  }
}

export const refreshLearningMessage = "请刷新后继续学习。";

export function inStudyTransaction<T>(work: (tx: Prisma.TransactionClient, now: Date) => Promise<T>) {
  return db.$transaction(async (tx) => {
    // Take SQLite's write lock before reading group or submission state so
    // concurrent tabs see the last committed result before making a change.
    const count = await tx.$executeRaw`UPDATE "User" SET "displayName" = "displayName" WHERE "id" = ${demoUserId}`;
    if (count === 0) throw new LearningError("请先初始化演示数据。", 503);
    return work(tx, new Date());
  });
}

export function endStudySession(kind: StudyKind, sessionId: string) {
  return inStudyTransaction(async (tx) => {
    if (kind === "LEARN") {
      const round = await tx.learnRound.findFirst({
        where: { sessionId, session: { kind, userId: demoUserId } },
        select: { sessionId: true },
      });
      if (round) throw new LearningError(refreshLearningMessage);
    }
    // The next draw uses saved word progress and the currently enabled sources.
    const result = await tx.studySession.updateMany({
      where: { id: sessionId, userId: demoUserId, kind },
      data: { active: null },
    });
    if (result.count === 0) throw new LearningError("找不到这组题目，请刷新。", 404);
    return { ended: true };
  });
}

export async function readStudyCapacities(tx: Prisma.TransactionClient = db) {
  return (await tx.studySettings.findUnique({
    where: { userId: demoUserId }, select: capacityFields,
  })) ?? defaultCapacities;
}

export function setStudyCapacity(kind: StudyKind, capacity: unknown) {
  const { min, max } = studyCapacityRange;
  if (typeof capacity !== "number" || !Number.isInteger(capacity) || capacity < min || capacity > max) {
    throw new LearningError(`组容量必须是 ${min}–${max} 的整数。`, 400);
  }
  const data = kind === "LEARN" ? { learnCapacity: capacity } : { reviewCapacity: capacity };
  return inStudyTransaction((tx) => tx.studySettings.upsert({
    where: { userId: demoUserId },
    create: { userId: demoUserId, ...data },
    update: data,
    select: capacityFields,
  }));
}
