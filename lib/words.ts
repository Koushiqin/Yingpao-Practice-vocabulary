import { Prisma } from "@prisma/client";
import { bookPageNumber } from "./books";
import { db } from "./db";
import { demoUserId } from "./demo-account";

const pageSize = 10;
const systemMembership = Prisma.sql`
  EXISTS (
    SELECT 1 FROM "BookWord" AS member
    JOIN "Book" AS source ON source."id" = member."bookId"
    WHERE member."wordId" = word."id" AND source."kind" = 'SYSTEM'
  )
`;

type SystemWord = { id: string; spelling: string; meaning: string; inBook?: boolean };

export async function searchSystemWords(params: URLSearchParams, bookId?: string) {
  if (bookId && !await db.book.findFirst({
    where: { id: bookId, ownerId: demoUserId, kind: "CUSTOM" }, select: { id: true },
  })) return null;
  const query = params.get("q")?.trim();
  const page = bookPageNumber(params.get("page"));
  const membership = bookId ? Prisma.sql`, EXISTS (
    SELECT 1 FROM "BookWord" AS member
    WHERE member."bookId" = ${bookId} AND member."wordId" = word."id"
  ) AS "inBook"` : Prisma.empty;
  const rows = query ? await db.$queryRaw<SystemWord[]>`
    SELECT word."id", word."spelling", word."meaning" ${membership}
    FROM "Word" AS word
    WHERE instr(lower(word."spelling"), lower(${query})) > 0 AND ${systemMembership}
    ORDER BY word."spelling" COLLATE NOCASE, word."id"
    LIMIT ${pageSize + 1} OFFSET ${(page - 1) * pageSize}
  ` : [];
  const items = rows.slice(0, pageSize);
  return {
    items: bookId ? items.map(word => ({ ...word, inBook: Boolean(word.inBook) })) : items,
    page,
    hasNextPage: rows.length > pageSize,
  };
}

export function addSystemWord(bookId: string, wordId: string) {
  const eligiblePair = Prisma.sql`
    FROM "Book" AS book CROSS JOIN "Word" AS word
    WHERE book."id" = ${bookId} AND book."ownerId" = ${demoUserId} AND book."kind" = 'CUSTOM'
      AND word."id" = ${wordId} AND ${systemMembership}
  `;
  return db.$transaction(async (tx) => {
    const count = await tx.$executeRaw`
      INSERT INTO "BookWord" ("bookId", "wordId")
      SELECT book."id", word."id" ${eligiblePair}
      ON CONFLICT ("bookId", "wordId") DO NOTHING
    `;
    if (count > 0) return { wordId, added: true };
    const matching = await tx.$queryRaw<{ id: string }[]>`SELECT word."id" ${eligiblePair}`;
    return matching.length > 0 ? { wordId, added: false } : null;
  });
}
