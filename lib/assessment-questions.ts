import { Prisma } from "@prisma/client";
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

const temporaryDatabaseCodes = new Set(["P1001", "P1002", "P1008", "P1017", "P2024", "P2028", "P2034", "P2037"]);

export function isTemporaryQuestionError(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError) return temporaryDatabaseCodes.has(error.code);
  if (error instanceof Prisma.PrismaClientInitializationError) return temporaryDatabaseCodes.has(error.errorCode ?? "");
  return error instanceof Prisma.PrismaClientUnknownRequestError && /SQLITE_(BUSY|LOCKED)|database is locked/i.test(error.message);
}
