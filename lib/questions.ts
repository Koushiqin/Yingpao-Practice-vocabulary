import type { Prisma } from "@prisma/client";
import { customWordPrefix } from "./custom-word";
import { demoUserId } from "./demo-account";
import type { RevealedAnswer, StudyExample, StudyExplanation } from "./learning-contract";
import { shuffle } from "./shuffle";

function normalizedText(text: string) {
  return text.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

type WordMeanings = { meaning: string; meaningZh: string | null; meaningEn: string | null };
type QuestionWord = WordMeanings & { id: string; spelling: string; meaningVersion: number; examples: Prisma.JsonValue };

function selectAnswer(word: WordMeanings): { language: keyof WordMeanings; meaning: string } {
  const zh = word.meaningZh?.trim();
  if (zh) return { language: "meaningZh", meaning: zh };
  const en = word.meaningEn?.trim();
  if (en) return { language: "meaningEn", meaning: en };
  return { language: "meaning", meaning: word.meaning };
}

export function primaryMeaning(word: WordMeanings) {
  return selectAnswer(word).meaning;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function readExamples(value: unknown): StudyExample[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((example) => {
    if (!isRecord(example) || typeof example.sentence !== "string") return [];
    const { sentence, translation } = example;
    return [{ sentence, ...(typeof translation === "string" && translation ? { translation } : {}) }];
  });
}

function explanation(meaningZh: unknown, meaningEn: unknown, examples: unknown): StudyExplanation | undefined {
  const zh = typeof meaningZh === "string" ? meaningZh.trim() : "";
  const en = typeof meaningEn === "string" ? meaningEn.trim() : "";
  const paired = readExamples(examples);
  if (!zh && !en && paired.length === 0) return;
  return { ...(zh ? { meaningZh: zh } : {}), ...(en ? { meaningEn: en } : {}), examples: paired };
}

export function questionContent(word: QuestionWord) {
  const snapshot = explanation(word.meaningZh, word.meaningEn, word.examples);
  return {
    meaning: primaryMeaning(word),
    meaningVersion: word.meaningVersion,
    ...(snapshot ? { explanation: snapshot } : {}),
  };
}

export function revealedAnswer(question: { meaning: string; explanation: Prisma.JsonValue }): RevealedAnswer {
  const stored = question.explanation;
  const snapshot = isRecord(stored) ? explanation(stored.meaningZh, stored.meaningEn, stored.examples) : undefined;
  return { meaning: question.meaning, ...(snapshot ? { explanation: snapshot } : {}) };
}

export async function questionOptions(tx: Prisma.TransactionClient, word: QuestionWord) {
  const source: Prisma.BookWhereInput = word.id.startsWith(customWordPrefix)
    ? { ownerId: demoUserId, kind: "CUSTOM", members: { some: { wordId: word.id } } }
    : { kind: "SYSTEM" };
  const { language, meaning: answer } = selectAnswer(word);
  const sources = language === "meaningZh" && word.id.startsWith(customWordPrefix)
    ? [source, { kind: "SYSTEM" as const }]
    : [source];
  const rows = await tx.word.findMany({
    where: {
      [language]: language === "meaning" ? { not: answer } : { not: null },
      memberships: { some: { book: { OR: sources } } },
    },
    distinct: language === "meaning"
      ? ["spelling", "meaning", "meaningZh", "meaningEn"]
      : ["spelling", language],
    select: { spelling: true, meaning: true, meaningZh: true, meaningEn: true },
  });
  const candidates = language === "meaning"
    ? rows.filter((row) => selectAnswer(row).language === "meaning")
    : rows.map((row) => ({ spelling: row.spelling, meaning: row[language]?.trim() ?? "" }));
  const seen = new Set(["", normalizedText(answer)]);
  const spellingKey = normalizedText(word.spelling);
  for (const { spelling, meaning } of candidates) {
    if (normalizedText(spelling) === spellingKey) seen.add(normalizedText(meaning));
  }
  const alternatives: string[] = [];
  for (const { meaning } of shuffle(candidates)) {
    const key = normalizedText(meaning);
    if (seen.has(key)) continue;
    seen.add(key);
    alternatives.push(meaning);
    if (alternatives.length === 3) break;
  }
  // Empty options mark the self-assessment mode in the persistent question.
  return alternatives.length ? shuffle([answer, ...alternatives]) : [];
}

export function readOptions(value: Prisma.JsonValue): string[] {
  if (Array.isArray(value) && value.every((option) => typeof option === "string")) return value;
  throw new Error("Invalid stored learning question options");
}
