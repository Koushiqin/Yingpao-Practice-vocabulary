import type { Prisma } from "@prisma/client";
import type { AssessmentMethod } from "./assessment-methods";
import { questionContent, questionOptions, type QuestionWord } from "./questions";

export type AssessmentWord = QuestionWord;
export type AssessmentQuestionBuild =
  | { kind: "ready"; data: Omit<Prisma.StudyQuestionUncheckedCreateInput, "itemId"> }
  | { kind: "unavailable" };

export async function buildAssessmentQuestion(
  tx: Prisma.TransactionClient, userId: string, word: AssessmentWord, method: AssessmentMethod,
): Promise<AssessmentQuestionBuild> {
  const content = questionContent(word);
  if (!content.meaning.trim()) return { kind: "unavailable" };
  const options = method === "choice" ? await questionOptions(tx, userId, word) : [];
  if (method === "choice" && !options.length) return { kind: "unavailable" };
  return { kind: "ready", data: { ...content, options } };
}
