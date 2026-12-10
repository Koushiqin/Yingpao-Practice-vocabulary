import { Prisma } from "@prisma/client";
import { db } from "./db";
import { demoUserId } from "./demo-account";

export const learnedSortLabels = {
  newest: "首次完成时间从新到旧",
  oldest: "首次完成时间从旧到新",
  alphabetical: "英文字母顺序",
} as const;

type LearnedSort = keyof typeof learnedSortLabels;
type LearnedWord = {
  wordId: string;
  spelling: string;
  meaning: string;
  firstLearnedAt: Date;
  meaningZh?: string | null;
  meaningEn?: string | null;
};
type LearnedQuery = { bookId?: string; sort: LearnedSort; page: number };
const pageSize = 20;

const orderBy = {
  newest: Prisma.sql`progress."firstLearnedAt" DESC`,
  oldest: Prisma.sql`progress."firstLearnedAt" ASC`,
  alphabetical: Prisma.sql`word."spelling" COLLATE NOCASE ASC`,
};

export function learnedQuery(params: URLSearchParams): LearnedQuery {
  const sort = params.get("sort");
  const page = Number(params.get("page"));
  return {
    bookId: params.get("bookId") || undefined,
    sort: sort === "oldest" || sort === "alphabetical" ? sort : "newest",
    page: Number.isSafeInteger(page) && page > 0 && page <= Math.floor(Number.MAX_SAFE_INTEGER / pageSize) ? page : 1,
  };
}

export async function listLearnedWords({ bookId, sort, page }: LearnedQuery, includeMeanings = false) {
  const bookFilter = bookId ? Prisma.sql`
    AND EXISTS (
      SELECT 1 FROM "BookWord" AS member
      JOIN "Book" AS book ON book."id" = member."bookId"
      WHERE member."wordId" = progress."wordId"
        AND book."id" = ${bookId}
        AND (book."kind" = 'SYSTEM' OR book."ownerId" = ${demoUserId})
    )
  ` : Prisma.empty;
  const items = await db.$queryRaw<LearnedWord[]>`
    SELECT progress."wordId", progress."firstLearnedAt", word."spelling", word."meaning"
      ${includeMeanings ? Prisma.sql`, word."meaningZh", word."meaningEn"` : Prisma.empty}
    FROM "WordProgress" AS progress
    JOIN "Word" AS word ON word."id" = progress."wordId"
    WHERE progress."userId" = ${demoUserId} ${bookFilter}
    ORDER BY ${orderBy[sort]}, progress."wordId" ASC
    LIMIT ${pageSize + 1} OFFSET ${(page - 1) * pageSize}
  `;
  return { items: items.slice(0, pageSize), page, hasNextPage: items.length > pageSize };
}

export function listLearnedBookFilters() {
  return db.book.findMany({
    where: { OR: [{ kind: "SYSTEM" }, { ownerId: demoUserId }] },
    orderBy: [{ title: "asc" }, { id: "asc" }],
    select: { id: true, title: true },
  });
}
