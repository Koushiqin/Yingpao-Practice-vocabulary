import type { Prisma } from "@prisma/client";
import { customWordPrefix } from "./custom-word";
import { demoUserId } from "./demo-account";
import { shuffle } from "./shuffle";

function normalizedText(text: string) {
  return text.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

export async function questionOptions(tx: Prisma.TransactionClient, word: { id: string; spelling: string; meaning: string }) {
  const source: Prisma.BookWhereInput = word.id.startsWith(customWordPrefix)
    ? { ownerId: demoUserId, kind: "CUSTOM", members: { some: { wordId: word.id } } }
    : { kind: "SYSTEM" };
  const candidates = await tx.word.findMany({
    where: {
      meaning: { not: word.meaning },
      memberships: { some: { book: source } },
    },
    distinct: ["spelling", "meaning"],
    select: { spelling: true, meaning: true },
  });
  const seen = new Set(["", normalizedText(word.meaning)]);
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
  return alternatives.length ? shuffle([word.meaning, ...alternatives]) : [];
}

export function readOptions(value: Prisma.JsonValue): string[] {
  if (Array.isArray(value) && value.every((option) => typeof option === "string")) return value;
  throw new Error("Invalid stored learning question options");
}
