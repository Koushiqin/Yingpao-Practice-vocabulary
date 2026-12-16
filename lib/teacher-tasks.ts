import type { Prisma } from "@prisma/client";
import { normalizeAssessmentMethods, type AssessmentMethod } from "./assessment-methods";
import { db } from "./db";
import { learningDay, shanghaiTimeZone } from "./learning-day";
import { resolveOrCreateStudent } from "./student-identity";
import { blockingTeacherBatches, teacherTaskOrder } from "./teacher-task-batches";
import { InvalidTeacherTaskError, isTaskCalendarDay, isTaskCount, resolveTaskRange, taskDeadline, taskQuotaOn } from "./teacher-task-range";

export type TeacherTaskInput = {
  taskId: string;
  bookId: string;
  version: string;
  publishedAt: string;
  startDay: string;
  startPosition: number;
  wordCount: number;
  plannedDays: number;
  studentIds: string[];
  assessmentMethods?: AssessmentMethod[];
};

export class TeacherTaskConflictError extends Error {}

export type StudentTeacherTask = {
  taskId: string;
  bookTitle: string;
  version: string;
  startDay: string;
  deadline: string;
  startPosition: number;
  wordCount: number;
  hasStarted: boolean;
  overdue: boolean;
  passedCount: number;
  remainingCount: number;
  todayPlanned: number;
  todayBatch: { total: number; passed: number } | null;
  olderBatches: Array<{ day: string; total: number; passed: number; remaining: number }>;
};

export type TeacherDay = {
  hasPlan: boolean;
  hasPending: boolean;
  tasks: StudentTeacherTask[];
};

export async function syncTeacherTask(input: TeacherTaskInput): Promise<{ taskId: string }> {
  const { taskId, bookId, version, startDay, startPosition, wordCount, plannedDays } = input;
  const assessmentMethods = normalizeAssessmentMethods(input.assessmentMethods);
  const studentIds = [...new Set(input.studentIds)].sort();
  if (!taskId.trim() || !bookId.trim() || !version.trim() || !studentIds.length || studentIds.some(id => !id.trim())) {
    throw new InvalidTeacherTaskError("任务、词书版本和接收学生均需有效。");
  }
  if (!isTaskCount(startPosition)) throw new InvalidTeacherTaskError("词书起始位置必须为有效正整数。");
  const deadline = taskDeadline(startDay, wordCount, plannedDays);
  const publishedAt = new Date(input.publishedAt);
  if (!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(input.publishedAt)
    || !isTaskCalendarDay(input.publishedAt.slice(0, 10)) || !Number.isFinite(publishedAt.getTime())) {
    throw new InvalidTeacherTaskError("发布时间必须为带时区的有效时间。");
  }

  return db.$transaction(async tx => {
    // Acquire SQLite's write lock before checking the idempotency key.
    await tx.$executeRaw`UPDATE "TeacherTask" SET "id" = "id" WHERE "id" = ${taskId}`;
    const saved = await tx.teacherTask.findUnique({
      where: { id: taskId },
      include: { recipients: { select: { user: { select: { hostStudentId: true } } } } },
    });
    if (saved) {
      const savedStudents = saved.recipients.map(({ user }) => user.hostStudentId).sort();
      if (saved.bookId === bookId && saved.version === version && saved.startDay === startDay
        && saved.startPosition === startPosition && saved.wordCount === wordCount && saved.plannedDays === plannedDays
        && saved.publishedAt.getTime() === publishedAt.getTime() && savedStudents.length === studentIds.length
        && studentIds.every((id, index) => savedStudents[index] === id)
        && JSON.stringify(saved.assessmentMethods) === JSON.stringify(assessmentMethods ?? null)) {
        return { taskId };
      }
      throw new TeacherTaskConflictError("该任务编号已使用，不能覆盖原任务。");
    }

    const { wordIds } = await resolveTaskRange(tx, input);
    const recipients = [];
    for (const studentId of studentIds) recipients.push(await resolveOrCreateStudent(tx, studentId));
    await tx.teacherTask.create({ data: {
      id: taskId, bookId, version, startPosition, wordCount, startDay, plannedDays, deadline, publishedAt, assessmentMethods,
      choicePolicy: assessmentMethods?.includes("choice") ? "fixed" : "dynamic",
      words: { createMany: { data: wordIds.map((wordId, offset) => ({ wordId, position: startPosition + offset })) } },
      recipients: { createMany: { data: recipients } },
    } });
    return { taskId };
  });
}

export async function listStudentTeacherTasks(userId: string, now: Date): Promise<StudentTeacherTask[]> {
  return (await readTeacherDay(db, userId, now)).tasks;
}

export async function readTeacherDay(tx: Prisma.TransactionClient, userId: string, now: Date): Promise<TeacherDay> {
  const today = learningDay(now, 0, shanghaiTimeZone);
  const startOfToday = new Date(today + "T00:00:00+08:00");
  const blockingBatches = blockingTeacherBatches(today);
  const tasks = await tx.teacherTask.findMany({
    where: { recipients: { some: { userId } } },
    orderBy: teacherTaskOrder,
    select: {
      id: true, version: true, startDay: true, deadline: true, startPosition: true, wordCount: true,
      plannedDays: true,
      bookVersion: { select: { bookTitle: true } },
      recipients: {
        where: { userId },
        select: {
          _count: { select: { passes: true, batches: { where: blockingBatches } } },
          batches: {
            where: { OR: [
              blockingBatches,
              { day: { lt: today }, words: { some: { pass: { answeredAt: { gte: startOfToday, lte: now } } } } },
            ] },
            orderBy: { day: "asc" },
            select: {
              day: true,
              _count: { select: { words: true } },
              words: { where: { pass: { isNot: null } }, select: { wordId: true } },
            },
          },
        },
      },
    },
  });
  const views = tasks.map(({ id, bookVersion, recipients: [recipient], plannedDays, ...task }) => {
    const batches = recipient.batches.map(({ day, _count, words }) => ({
      day, total: _count.words, passed: words.length, remaining: _count.words - words.length,
    }));
    const batch = batches.find(({ day }) => day === today);
    const olderBatches = batches.filter(({ day }) => day < today);
    const passedCount = recipient._count.passes;
    const remainingCount = task.wordCount - passedCount;
    const todayPlanned = recipient._count.batches > 0 ? 0
      : Math.min(remainingCount, taskQuotaOn({ ...task, plannedDays }, today));
    return {
      taskId: id, bookTitle: bookVersion.bookTitle, ...task, hasStarted: task.startDay <= today,
      overdue: today > task.deadline && remainingCount > 0,
      passedCount, remainingCount, todayPlanned, olderBatches,
      todayBatch: batch ? { total: batch.total, passed: batch.passed } : null,
    };
  });
  return {
    hasPlan: views.some(task => task.todayBatch || task.todayPlanned || task.olderBatches.length),
    hasPending: views.some(task => task.todayPlanned > 0
      || (task.todayBatch && task.todayBatch.passed < task.todayBatch.total)
      || task.olderBatches.some(({ remaining }) => remaining > 0)),
    tasks: views,
  };
}
