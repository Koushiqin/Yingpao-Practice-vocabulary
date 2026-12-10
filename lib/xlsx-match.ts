import { db } from "./db";
import type { XlsxPreviewRow } from "./xlsx-preview-contract";

const fields = ["phoneticUk", "phoneticUs", "meaningZh", "meaningEn"] as const;
export const emptyMatch = { phoneticUk: "", phoneticUs: "", meaningZh: "", meaningEn: "" };
type Input = Pick<XlsxPreviewRow, "spelling" | typeof fields[number]>;

export async function matchPreviewRows<T extends Input>(rows: T[]) {
  const key = (value: string) => value.trim().toLowerCase();
  const wanted = new Set(rows.map(row => key(row.spelling)).filter(Boolean));
  const sources = await db.word.findMany({
    where: { memberships: { some: { book: { kind: "SYSTEM" } } } },
    select: { spelling: true, phoneticUk: true, phoneticUs: true, meaningZh: true, meaningEn: true },
    orderBy: { id: "asc" },
  });
  const bySpelling = new Map<string, typeof sources>();
  for (const source of sources) {
    const spelling = key(source.spelling);
    if (!wanted.has(spelling)) continue;
    const group = bySpelling.get(spelling);
    if (group) group.push(source);
    else bySpelling.set(spelling, [source]);
  }
  return rows.map(row => {
    const missing = fields.filter(field => !row[field].trim());
    let best;
    let score = 0;
    for (const source of bySpelling.get(key(row.spelling)) ?? []) {
      const count = missing.filter(field => source[field]?.trim()).length;
      if (count > score) { best = source; score = count; }
    }
    const filled = { ...row };
    if (best) for (const field of missing) filled[field] = best[field]?.trim() ?? "";
    return filled;
  });
}
