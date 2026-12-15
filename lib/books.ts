import { randomUUID } from "node:crypto";
import { customWordPrefix, newCustomWordId, sameWordContent, wordContentFields } from "./custom-word";
import { db } from "./db";

const visibleBook = (userId: string) => ({ OR: [{ kind: "SYSTEM" as const }, { kind: "CUSTOM" as const, ownerId: userId }] });
const wordSummary = { id: true, spelling: true, meaning: true } as const;
const enabledByStudent = (userId: string) => ({ where: { userId }, select: { userId: true } });

export async function listBooks(userId: string, query?: string) {
  const title = query?.trim() ?? "";
  const books = await db.book.findMany({
    where: { ...visibleBook(userId), ...(title && { title: { contains: title } }) },
    orderBy: [{ kind: "desc" }, { id: "asc" }],
    select: {
      id: true,
      title: true,
      kind: true,
      enabled: enabledByStudent(userId),
      _count: { select: { members: true } },
      members: {
        take: 4,
        orderBy: { word: { spelling: "asc" } },
        select: { word: { select: wordSummary } },
      },
    },
  });
  if (!/[%_]/.test(title)) return books;

  // SQLite LIKE treats % and _ as wildcards. Check those searches literally,
  // with the same ASCII case folding that SQLite uses for regular searches.
  const foldAsciiCase = (text: string) => text.replace(/[A-Z]/g, letter => letter.toLowerCase());
  const needle = foldAsciiCase(title);
  return books.filter(book => foldAsciiCase(book.title).includes(needle));
}

export async function getBook(
  userId: string,
  id: string,
  page = 1,
  { ungroupedOnly = false, includeMeanings = false, includeWordContent = false }:
    { ungroupedOnly?: boolean; includeMeanings?: boolean; includeWordContent?: boolean } = {},
) {
  const pageSize = 40;
  const memberFilter = ungroupedOnly ? { unitMembers: { none: {} } } : {};
  const book = await db.book.findFirst({
    where: { id, ...visibleBook(userId) },
    select: {
      id: true,
      title: true,
      kind: true,
      enabled: enabledByStudent(userId),
      _count: { select: { members: { where: memberFilter } } },
      members: {
        skip: (page - 1) * pageSize,
        where: memberFilter,
        take: pageSize,
        orderBy: [{ word: { spelling: "asc" } }, { wordId: "asc" }],
        select: { word: { select: {
          ...wordSummary,
          meaningZh: includeMeanings || includeWordContent, meaningEn: includeMeanings || includeWordContent,
          phoneticUk: includeWordContent, phoneticUs: includeWordContent, examples: includeWordContent,
        } } },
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

export async function getBookUnits(userId: string, bookId: string) {
  const units = await db.bookUnit.findMany({
    where: { bookId, book: visibleBook(userId) },
    orderBy: { position: "asc" },
    select: { id: true, name: true, members: {
      orderBy: { position: "asc" },
      select: { member: { select: { word: { select: { id: true, ...wordContentFields } } } } },
    } },
  });
  return units.map(unit => ({ ...unit, members: unit.members.map(row => row.member) }));
}

export function bookPageNumber(value: string | null | undefined) {
  const page = Number(value);
  return Number.isSafeInteger(page) && page > 0 && page <= 50_000_000 ? page : 1;
}

export function createBook(userId: string, title: string) {
  return db.book.create({
    data: { id: randomUUID(), title, kind: "CUSTOM", ownerId: userId },
    select: { id: true },
  });
}

export async function renameBook(userId: string, bookId: string, title: string) {
  const [book] = await db.book.updateManyAndReturn({
    where: { id: bookId, kind: "CUSTOM", ownerId: userId },
    data: { title },
    select: { id: true, title: true },
  });
  return book ?? null;
}

export async function setBookEnabled(userId: string, bookId: string, enabled: boolean) {
  const book = await db.book.findFirst({ where: { id: bookId, ...visibleBook(userId) }, select: { id: true } });
  if (!book) return null;
  const key = { userId, bookId };
  if (enabled) {
    await db.enabledBook.upsert({ where: { userId_bookId: key }, create: key, update: {} });
  } else {
    await db.enabledBook.deleteMany({ where: key });
  }
  return { enabled };
}

export function addBookWord(userId: string, bookId: string, content: {
  spelling: string; meaning: string; meaningZh: string | null; meaningEn: string | null;
}) {
  return db.$transaction(async (tx) => {
    // Acquire the SQLite write lock before checking for a duplicate.
    const count = await tx.$executeRaw`
      UPDATE "Book" SET "title" = "title"
      WHERE "id" = ${bookId} AND "kind" = 'CUSTOM' AND "ownerId" = ${userId}
    `;
    if (count === 0) return null;

    const candidates = await tx.word.findMany({
      where: {
        id: { startsWith: customWordPrefix },
        memberships: { some: { bookId } },
      },
      select: { id: true, ...wordContentFields },
    });
    const duplicate = candidates.find((word) => sameWordContent(word, content));
    if (duplicate) return { id: duplicate.id, added: false };

    const word = await tx.word.create({
      data: { id: newCustomWordId(), ...content, memberships: { create: { bookId } } },
      select: { id: true },
    });
    return { ...word, added: true };
  });
}
