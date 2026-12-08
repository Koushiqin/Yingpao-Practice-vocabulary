import { createHash, randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { customWordKey, customWordPrefix, newCustomWordId } from "./custom-word";
import { demoUserId } from "./demo-account";
import type { ImportReport, ImportRow, ImportTarget } from "./import-contract";
import { ImportError, readImportFile } from "./import-file";
import { inStudyTransaction } from "./sessions";

type ImportFile = Awaited<ReturnType<typeof readImportFile>>;

function fingerprint(file: ImportFile, target: ImportTarget) {
  return createHash("sha256").update(JSON.stringify([file.format, target])).update(file.bytes).digest("hex");
}

function report(bookId: string | null, rows: ImportRow[]): ImportReport {
  const counts = { ready: 0, imported: 0, duplicate: 0, invalid: 0 };
  for (const row of rows) counts[row.status]++;
  return { bookId, counts, rows };
}

async function inspectRows(tx: Prisma.TransactionClient, file: ImportFile, target: ImportTarget) {
  const bookId = "bookId" in target ? target.bookId : null;
  if (bookId && !await tx.book.findFirst({
    where: { id: bookId, kind: "CUSTOM", ownerId: demoUserId }, select: { id: true },
  })) throw new ImportError("找不到自建词书。", 404);

  const existing = await tx.word.findMany({
    where: { memberships: { some: {
      OR: [{ book: { kind: "SYSTEM" } }, ...(bookId ? [{ bookId }] : [])],
    } } },
    select: { id: true, spelling: true, meaning: true, memberships: { where: { bookId: bookId ?? "" }, select: { bookId: true } } },
  });
  const duplicates = new Set(existing
    .filter(({ id, memberships }) => id.startsWith(customWordPrefix) && memberships.length > 0)
    .map(({ spelling, meaning }) => customWordKey(spelling, meaning)));
  const spellings = new Set(existing.map(({ spelling }) => spelling.trim().toLowerCase()));
  const rows = file.records.map(({ line, fields, malformed }): ImportRow => {
    const [spelling = "", meaning = ""] = fields.map((field) => field.trim());
    const normalized = spelling.toLowerCase();
    const row = { line, spelling, meaning, sameSpelling: spellings.has(normalized) };
    if (malformed || fields.length !== 2 || !spelling || !meaning) {
      return { ...row, status: "invalid", message: "每行须包含有效的单词和释义两列。" };
    }
    const key = customWordKey(spelling, meaning);
    if (duplicates.has(key)) return { ...row, status: "duplicate", message: "同词书中已有相同单词和释义。" };
    duplicates.add(key);
    spellings.add(normalized);
    return { ...row, status: "ready" };
  });
  return report(bookId, rows);
}

export async function previewImport(file: File, target: ImportTarget) {
  const parsed = await readImportFile(file);
  return inStudyTransaction(async (tx) => {
    const preview = await inspectRows(tx, parsed, target);
    const confirmationId = randomUUID();
    await tx.importConfirmation.create({
      data: { userId: demoUserId, id: confirmationId, fingerprint: fingerprint(parsed, target) },
    });
    return { ...preview, confirmationId };
  });
}

export async function confirmImport(file: File, target: ImportTarget, confirmationId: string) {
  const parsed = await readImportFile(file);
  return inStudyTransaction(async (tx) => {
    const where = { userId_id: { userId: demoUserId, id: confirmationId } };
    const confirmation = await tx.importConfirmation.findUnique({ where });
    if (!confirmation || confirmation.fingerprint !== fingerprint(parsed, target)) {
      throw new ImportError("文件或目标词书与预览不一致，请重新预览。", 409);
    }
    if (confirmation.result !== null) return confirmation.result;

    const preview = await inspectRows(tx, parsed, target);
    const words = preview.rows.filter(({ status }) => status === "ready").map(({ spelling, meaning }) => ({
      id: newCustomWordId(), spelling, meaning,
    }));
    let bookId = preview.bookId;
    if (words.length) {
      if (!bookId && "title" in target) {
        const book = await tx.book.create({
          data: { id: randomUUID(), title: target.title, kind: "CUSTOM", ownerId: demoUserId },
          select: { id: true },
        });
        bookId = book.id;
      }
      if (bookId === null) throw new Error("Import destination missing");
      const destinationId = bookId;
      await tx.word.createMany({ data: words });
      await tx.bookWord.createMany({ data: words.map(({ id }) => ({ bookId: destinationId, wordId: id })) });
    }
    const result = report(bookId, preview.rows.map((row) => row.status === "ready" ? { ...row, status: "imported" } : row));
    await tx.importConfirmation.update({ where, data: { result } });
    return result;
  });
}
