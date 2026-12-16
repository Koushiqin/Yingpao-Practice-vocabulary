import type { Prisma } from "@prisma/client";
import type { AssessmentMethod } from "./assessment-methods";
import { questionContent, questionOptions, type QuestionWord } from "./questions";

export type AssessmentWord = QuestionWord;
export type AssessmentQuestionBuild =
  | { kind: "ready"; data: Omit<Prisma.StudyQuestionUncheckedCreateInput, "itemId"> }
  | { kind: "unavailable" };

export function assessmentCandidates(methods: readonly AssessmentMethod[], random = Math.random): AssessmentMethod[] {
  const order = [...new Set(methods)];
  for (let index = order.length - 1; index > 0; index--) {
    const other = Math.floor(random() * (index + 1));
    [order[index], order[other]] = [order[other], order[index]];
  }
  return order;
}

export async function buildAssessmentQuestion(
  tx: Prisma.TransactionClient, userId: string, word: AssessmentWord, method: AssessmentMethod,
): Promise<AssessmentQuestionBuild> {
  const content = questionContent(word);
  if (!content.meaning.trim()) return { kind: "unavailable" };
  const options = method === "choice" ? await questionOptions(tx, userId, word) : [];
  if (method === "choice" && !options.length) return { kind: "unavailable" };
  return { kind: "ready", data: { ...content, options } };
}

export async function buildConfiguredAssessmentQuestion(
  tx: Prisma.TransactionClient, userId: string, word: AssessmentWord, order: readonly AssessmentMethod[],
) {
  for (const [candidateIndex, assessmentMethod] of order.entries()) {
    const build = await buildAssessmentQuestion(tx, userId, word, assessmentMethod);
    if (build.kind === "ready") {
      return { candidateIndex, data: { ...build.data, assessmentMethod, assessmentFallback: false } };
    }
  }
  if (order.includes("self-assessment")) return null;
  const fallback = await buildAssessmentQuestion(tx, userId, word, "self-assessment");
  return fallback.kind === "ready" ? {
    candidateIndex: order.length,
    data: { ...fallback.data, assessmentMethod: "self-assessment" as const, assessmentFallback: true },
  } : null;
}
