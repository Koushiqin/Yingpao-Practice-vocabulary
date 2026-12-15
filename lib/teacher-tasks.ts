import { db } from "./db";
import { learningDay } from "./learning-day";
import { resolveOrCreateStudent } from "./student-identity";
import { InvalidTeacherTaskError, isTaskCalendarDay, isTaskCount, resolveTaskRange, taskDeadline } from "./teacher-task-range";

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
  passedCount: number;
  todayBatch: { total: number; passed: number } | null;
};

export async function syncTeacherTask(input: TeacherTaskInput): Promise<{ taskId: string }> {
  const { taskId, bookId, version, startDay, startPosition, wordCount, plannedDays } = input;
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
        && studentIds.every((id, index) => savedStudents[index] === id)) {
        return { taskId };
      }
      throw new TeacherTaskConflictError("该任务编号已使用，不能覆盖原任务。");
    }

    const { wordIds } = await resolveTaskRange(tx, input);
    const recipients = [];
    for (const studentId of studentIds) recipients.push(await resolveOrCreateStudent(tx, studentId));
    await tx.teacherTask.create({ data: {
      id: taskId, bookId, version, startPosition, wordCount, startDay, plannedDays, deadline, publishedAt,
      words: { createMany: { data: wordIds.map((wordId, offset) => ({ wordId, position: startPosition + offset })) } },
      recipients: { createMany: { data: recipients } },
    } });
    return { taskId };
  });
}

export async function listStudentTeacherTasks(userId: string, now: Date): Promise<StudentTeacherTask[]> {
  const today = learningDay(now, 0, "Asia/Shanghai");
  const tasks = await db.teacherTask.findMany({
    where: { recipients: { some: { userId } } },
    orderBy: [{ deadline: "asc" }, { publishedAt: "asc" }, { id: "asc" }],
    select: {
      id: true, version: true, startDay: true, deadline: true, startPosition: true, wordCount: true,
      bookVersion: { select: { bookTitle: true } },
      recipients: {
        where: { userId },
        select: {
          _count: { select: { passes: true } },
          batches: {
            where: { day: today },
            select: {
              _count: { select: { words: true } },
              words: { where: { pass: { isNot: null } }, select: { wordId: true } },
            },
          },
        },
      },
    },
  });
  return tasks.map(({ id, bookVersion, recipients: [recipient], ...task }) => {
    const [batch] = recipient.batches;
    return {
      taskId: id, bookTitle: bookVersion.bookTitle, ...task, hasStarted: task.startDay <= today,
      passedCount: recipient._count.passes,
      todayBatch: batch ? { total: batch._count.words, passed: batch.words.length } : null,
    };
  });
}
