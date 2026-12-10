import { createHash, randomUUID } from "node:crypto";
import { importedWordContentKey, newCustomWordId } from "./custom-word";
import { db } from "./db";
import { demoUserId } from "./demo-account";
import { ImportError } from "./import-error";
import { maxWordsPerUnit, type XlsxConfirmDraft, type XlsxPreview } from "./xlsx-preview-contract";
import type { XlsxTiming } from "./xlsx-timing";

type ConfirmUnit = XlsxConfirmDraft["units"][number];
type ConfirmRow = ConfirmUnit["rows"][number];
type FingerprintField = keyof Omit<XlsxConfirmDraft, "previewId"> | keyof ConfirmUnit | keyof ConfirmRow
  | keyof NonNullable<ConfirmRow["examples"]>[number];

// JSON.stringify uses this order for object fields, so changes can invalidate stored hashes.
const fingerprintFieldOrder = [
  "title", "units", "rows", "id", "spelling", "phoneticUk", "phoneticUs", "meaningZh", "meaningEn",
  "examples", "sentence", "translation",
] as const satisfies readonly FingerprintField[];
// Require completeness as well as checking that every listed key is a draft field.
const fingerprintFields: FingerprintField extends (typeof fingerprintFieldOrder)[number] ? FingerprintField[] : never =
  [...fingerprintFieldOrder];

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ImportError("草稿格式无效。");
  return value as Record<string, unknown>;
}

function text(value: unknown) {
  if (typeof value !== "string") throw new ImportError("草稿字段格式无效。");
  return value.trim();
}

function content(row: Record<string, unknown>, location: string) {
  const spelling = text(row.spelling);
  const meaningZh = text(row.meaningZh);
  const meaningEn = text(row.meaningEn);
  if (!spelling || [...spelling].length > 50) throw new ImportError(location + "单词须填写 1 至 50 个字符。");
  if (!meaningZh && !meaningEn) throw new ImportError(location + "请填写中文解释或英文解释。");
  if (!Array.isArray(row.examples)) throw new ImportError(location + "请修正例句与译文配对。");
  const examples = row.examples.map((value: unknown) => {
    const pair = object(value);
    const sentence = text(pair.sentence);
    const translation = text(pair.translation);
    if (!sentence) throw new ImportError(location + "请填写例句原文。");
    return { sentence, translation: translation === "-" ? "" : translation };
  });
  return { spelling, meaningZh: meaningZh || null, meaningEn: meaningEn || null, meaning: meaningZh || meaningEn,
    phoneticUk: text(row.phoneticUk), phoneticUs: text(row.phoneticUs), examples };
}

function prepare(units: unknown, original: XlsxPreview["units"], bookId: string) {
  if (!Array.isArray(units)) throw new ImportError("请提交分单元草稿。");
  const originals = new Map(original.map((unit, position) => [unit.id, { ...unit, position }]));
  const retained = new Set<string>();
  const words = new Map<string, ReturnType<typeof content> & { id: string }>();
  const memberships: { bookId: string; unitId: string; wordId: string; position: number }[] = [];
  const bookUnits: { bookId: string; id: string; name: string; position: number }[] = [];
  for (const value of units) {
    const unit = object(value);
    const saved = originals.get(text(unit.id));
    if (!saved || retained.has(saved.id) || !Array.isArray(unit.rows)) throw new ImportError("单元标识无效或重复。");
    retained.add(saved.id);
    if (!unit.rows.length) continue;
    if (unit.rows.length > maxWordsPerUnit) throw new ImportError(`「${saved.name}」超过每单元 ${maxWordsPerUnit} 词的上限。`);
    bookUnits.push({ bookId, id: saved.id, name: saved.name, position: saved.position });
    const lines = new Map(saved.rows.map(row => [row.id, row.line]));
    const keys = new Set<string>();
    for (const value of unit.rows) {
      const row = object(value);
      const id = text(row.id);
      const position = lines.get(id);
      if (position === undefined) throw new ImportError("原始行标识无效、重复或属于其他单元。");
      lines.delete(id);
      const location = `「${saved.name}」第 ${position} 行：`;
      const fields = content(row, location);
      const key = importedWordContentKey(fields);
      if (keys.has(key)) throw new ImportError(location + "与同单元其他词条重复，请修改或删除。");
      keys.add(key);
      const word = words.get(key) ?? { ...fields, id: newCustomWordId() };
      words.set(key, word);
      memberships.push({ bookId, unitId: saved.id, wordId: word.id, position });
    }
  }
  if (!words.size) throw new ImportError("至少保留一条有效词条。");
  return { words: [...words.values()], bookUnits, memberships };
}

export async function confirmXlsx(input: unknown, timing?: XlsxTiming) {
  const draft = object(input);
  const key = { userId: demoUserId, id: text(draft.previewId) };
  const where = { userId_id: key };
  const saved = await db.xlsxImportPreview.findUnique({ where });
  if (!saved) throw new ImportError("找不到当前用户的预览。", 404);
  // Bind only submitted editable content and identities, independent of JSON property order.
  const fingerprint = createHash("sha256").update(JSON.stringify(draft, fingerprintFields)).digest("hex");
  function previous(record: { confirmedHash: string | null; confirmedBookId: string | null }) {
    if (record.confirmedHash !== fingerprint) throw new ImportError("该预览已用其他草稿确认。", 409);
    return { bookId: record.confirmedBookId! };
  }
  if (saved.confirmedHash) {
    timing?.("replay", 0);
    return previous(saved);
  }
  const title = text(draft.title);
  if (!title) throw new ImportError("请输入词书名称。");
  const bookId = randomUUID();
  const data = prepare(draft.units, saved.units as unknown as XlsxPreview["units"], bookId);
  const start = performance.now();
  const result = await db.$transaction(async tx => {
    const claim = await tx.xlsxImportPreview.updateMany({
      where: { ...key, confirmedHash: null }, data: { confirmedHash: fingerprint, confirmedBookId: bookId },
    });
    if (!claim.count) return previous(await tx.xlsxImportPreview.findUniqueOrThrow({ where }));
    await tx.book.create({ data: { id: bookId, title, ownerId: demoUserId, kind: "CUSTOM" } });
    await tx.word.createMany({ data: data.words });
    await tx.bookWord.createMany({ data: data.words.map(word => ({ bookId, wordId: word.id })) });
    await tx.bookUnit.createMany({ data: data.bookUnits });
    await tx.unitWord.createMany({ data: data.memberships });
    return { bookId };
  }, { maxWait: 15_000, timeout: 30_000 });
  timing?.("db_write", performance.now() - start);
  return result;
}
