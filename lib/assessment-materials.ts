import type { Prisma } from "@prisma/client";

export type TeacherMaterialRef = { bookId: string; version: string };
export type AssessmentBuildContext = { choicePolicy: "dynamic" | "fixed"; source: TeacherMaterialRef | null };

export async function readFixedChoice(
  tx: Prisma.TransactionClient, source: TeacherMaterialRef, wordId: string,
): Promise<{ options: string[]; answer: string } | null> {
  const row = await tx.teacherBookVersionWord.findUnique({
    where: { bookId_version_wordId: { ...source, wordId } },
    select: { choiceOptions: true, choiceAnswer: true },
  });
  if (!row) return null;
  const { choiceOptions: options, choiceAnswer: answer } = row;
  if (!Array.isArray(options) || options.length < 2
    || !options.every((option): option is string => typeof option === "string" && /\p{Script=Han}/u.test(option))
    || answer === null || !options.includes(answer)) return null;
  const distinct = new Set(options.map(option => option.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase()));
  if (distinct.size !== options.length) return null;
  return { options, answer };
}

function chineseText(value: unknown): string | undefined {
  return typeof value === "string" && /\p{Script=Han}/u.test(value) ? value.trim() : undefined;
}

export async function readAcceptedMeaningsZh(
  tx: Prisma.TransactionClient, source: TeacherMaterialRef, wordId: string, meaningZh: string | null,
): Promise<string[]> {
  const row = await tx.teacherBookVersionWord.findUnique({
    where: { bookId_version_wordId: { ...source, wordId } },
    select: { meaningsZh: true },
  });
  const accepted = new Set<string>();
  if (Array.isArray(row?.meaningsZh)) {
    for (const entry of row.meaningsZh) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
      const meaning = chineseText(entry.meaning);
      if (!meaning) continue;
      accepted.add(meaning);
      if (Array.isArray(entry.aliases)) {
        for (const alias of entry.aliases) {
          const text = chineseText(alias);
          if (text) accepted.add(text);
        }
      }
    }
  }
  if (accepted.size) return [...accepted];
  const fallback = chineseText(meaningZh);
  return fallback ? [fallback] : [];
}
