import type { Prisma } from "@prisma/client";

const millisecondsPerDay = 86_400_000;
const maxPosition = 2_147_483_647;

export class InvalidTeacherTaskError extends Error {}

export function isTaskCount(value: number) {
  return Number.isInteger(value) && value >= 1 && value <= maxPosition;
}

export function isTaskCalendarDay(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function taskDeadline(startDay: string, wordCount: number, plannedDays: number) {
  if (!isTaskCalendarDay(startDay)) throw new InvalidTeacherTaskError("请输入有效的上海学习开始日。");
  if (!isTaskCount(wordCount) || !isTaskCount(plannedDays) || plannedDays > wordCount) {
    throw new InvalidTeacherTaskError("计划天数必须是 1 到总词数之间的整数。");
  }
  const first = Date.parse(startDay + "T00:00:00Z");
  const last = new Date(first + (plannedDays - 1) * millisecondsPerDay);
  if (!Number.isFinite(last.getTime()) || last.getUTCFullYear() > 9999) {
    throw new InvalidTeacherTaskError("任务截止日超出可用日期范围。");
  }
  return last.toISOString().slice(0, 10);
}

export function taskSchedule(startDay: string, wordCount: number, plannedDays: number): { deadline: string; quotas: number[] } {
  const deadline = taskDeadline(startDay, wordCount, plannedDays);
  const base = Math.floor(wordCount / plannedDays);
  const extra = wordCount % plannedDays;
  const quotas = Array.from({ length: plannedDays }, (_, day) => base + Number(day < extra));
  return { deadline, quotas };
}

export function taskQuotaOn(task: { startDay: string; wordCount: number; plannedDays: number }, day: string) {
  const { startDay, wordCount, plannedDays } = task;
  const index = (Date.parse(day) - Date.parse(startDay)) / millisecondsPerDay;
  if (index < 0) return 0;
  const planIndex = Math.min(index, plannedDays - 1);
  return Math.floor(wordCount / plannedDays) + Number(planIndex < wordCount % plannedDays);
}

export async function resolveTaskRange(tx: Prisma.TransactionClient, input: {
  bookId: string;
  version: string;
  startPosition: number;
  wordCount: number;
}): Promise<{ wordIds: string[]; bookTitle: string }> {
  const { bookId, version, startPosition, wordCount } = input;
  const endPosition = startPosition + wordCount - 1;
  if (!isTaskCount(startPosition) || !isTaskCount(wordCount) || !isTaskCount(endPosition)) {
    throw new InvalidTeacherTaskError("词书位置和总词数必须为有效正整数。");
  }

  const catalog = await tx.teacherBookVersion.findUnique({
    where: { bookId_version: { bookId, version }, book: { kind: "SYSTEM" } },
    select: {
      bookTitle: true,
      words: {
        where: { position: { gte: startPosition, lte: endPosition } },
        orderBy: { position: "asc" },
        select: { wordId: true },
      },
    },
  });
  if (!catalog) throw new InvalidTeacherTaskError("找不到指定的系统词书版本。");
  if (catalog.words.length !== wordCount) {
    throw new InvalidTeacherTaskError("选词范围超出该词书版本的有效位置。");
  }
  return { wordIds: catalog.words.map(({ wordId }) => wordId), bookTitle: catalog.bookTitle };
}
