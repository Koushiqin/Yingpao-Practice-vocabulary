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
