import { randomUUID } from "node:crypto";
import { customWordKey, customWordPrefix, newCustomWordId } from "./custom-word";
import { demoUserId } from "./demo-account";
import { db } from "./db";

const visibleBook = { OR: [{ kind: "SYSTEM" as const }, { ownerId: demoUserId }] };
const wordSummary = { id: true, spelling: true, meaning: true } as const;
const enabledByDemo = { where: { userId: demoUserId }, select: { userId: true } };

export function listDemoBooks() {
  return db.book.findMany({
    where: visibleBook,
    orderBy: [{ kind: "desc" }, { id: "asc" }],
    select: {
      id: true,
      title: true,
      kind: true,
      enabled: enabledByDemo,
      _count: { select: { members: true } },
      members: {
        take: 4,
        orderBy: { word: { spelling: "asc" } },
        select: { word: { select: wordSummary } },
      },
    },
  });
}

export async function getDemoBook(id: string, page = 1) {
  const pageSize = 40;
  const book = await db.book.findFirst({
    where: { id, ...visibleBook },
    select: {
      id: true,
      title: true,
      kind: true,
      enabled: enabledByDemo,
      _count: { select: { members: true } },
      members: {
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: [{ word: { spelling: "asc" } }, { wordId: "asc" }],
        select: { word: { select: wordSummary } },
      },
    },
  });
  if (!book) return null;
  const { _count, ...detail } = book;
  return {
    ...detail,
    enabled: book.enabled.length > 0,
    pageCount: Math.max(1, Math.ceil(_count.members / pageSize)),
  };
}

export function bookPageNumber(value: string | null | undefined) {
  const page = Number(value);
  return Number.isSafeInteger(page) && page > 0 && page <= 50_000_000 ? page : 1;
}

export function createDemoBook(title: string) {
  return db.book.create({
    data: { id: randomUUID(), title, kind: "CUSTOM", ownerId: demoUserId },
    select: { id: true },
  });
}

export async function setDemoBookEnabled(bookId: string, enabled: boolean) {
  const book = await db.book.findFirst({ where: { id: bookId, ...visibleBook }, select: { id: true } });
  if (!book) return null;
  const key = { userId: demoUserId, bookId };
  if (enabled) {
    await db.enabledBook.upsert({ where: { userId_bookId: key }, create: key, update: {} });
  } else {
    await db.enabledBook.deleteMany({ where: key });
  }
  return { enabled };
}

export function addDemoBookWord(bookId: string, spelling: string, meaning: string) {
  return db.$transaction(async (tx) => {
    // Acquire the SQLite write lock before checking for a duplicate.
    const count = await tx.$executeRaw`
      UPDATE "Book" SET "title" = "title"
      WHERE "id" = ${bookId} AND "kind" = 'CUSTOM' AND "ownerId" = ${demoUserId}
    `;
    if (count === 0) return null;

    const key = customWordKey(spelling, meaning);
    const candidates = await tx.word.findMany({
      where: {
        id: { startsWith: customWordPrefix },
        meaning,
        memberships: { some: { bookId } },
      },
      select: wordSummary,
    });
    const duplicate = candidates.find((word) => customWordKey(word.spelling, word.meaning) === key);
    if (duplicate) return { id: duplicate.id, added: false };

    const word = await tx.word.create({
      data: { id: newCustomWordId(), spelling, meaning, memberships: { create: { bookId } } },
      select: { id: true },
    });
    return { ...word, added: true };
  });
}
