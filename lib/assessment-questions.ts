import { Prisma, type StudyQuestion } from "@prisma/client";
import type { AssessmentMethod } from "./assessment-methods";
import type { RoundTestCard } from "./learn-rounds-contract";
import type { AnswerInput, QuestionRef } from "./learning-contract";
import { validateStudyAnswer } from "./learning";
import { questionContent, questionOptions, readOptions, revealedAnswer, type QuestionWord } from "./questions";
import { LearningError, refreshLearningMessage } from "./sessions";
import { isCorrectStudyAnswer } from "./study-rules";

export type AssessmentWord = QuestionWord;
export type AssessmentQuestionBuild =
  | { kind: "ready"; data: Omit<Prisma.StudyQuestionUncheckedCreateInput, "itemId"> }
  | { kind: "unavailable" };

export type RoundCardIdentity = QuestionRef & Pick<RoundTestCard, "wordId" | "spelling">;
export type AssessmentQuestionSnapshot = Pick<StudyQuestion, "assessmentMethod" | "options" | "revealedAt" | "meaning" | "explanation">;

export type AssessmentQuestionHandler = {
  build(tx: Prisma.TransactionClient, userId: string, word: AssessmentWord): Promise<AssessmentQuestionBuild>;
  card(ref: RoundCardIdentity, question: AssessmentQuestionSnapshot): RoundTestCard;
  validateReveal(question: AssessmentQuestionSnapshot): void;
  judge(input: AnswerInput, question: AssessmentQuestionSnapshot): boolean;
  matchesSubmission(input: AnswerInput, answer: string): boolean;
};

export function assessmentCandidates(methods: readonly AssessmentMethod[], random = Math.random): AssessmentMethod[] {
  const order = [...new Set(methods)];
  for (let index = order.length - 1; index > 0; index--) {
    const other = Math.floor(random() * (index + 1));
    [order[index], order[other]] = [order[other], order[index]];
  }
  return order;
}

async function buildQuestion(
  word: AssessmentWord, loadOptions?: () => Promise<string[]>,
): Promise<AssessmentQuestionBuild> {
  const content = questionContent(word);
  if (!content.meaning.trim()) return { kind: "unavailable" };
  const options = loadOptions ? await loadOptions() : [];
  if (loadOptions && !options.length) return { kind: "unavailable" };
  return { kind: "ready", data: { ...content, options } };
}

function requireChoiceAnswer(): never {
  throw new LearningError("这道题需要选择释义。", 400);
}

const handlers: Record<AssessmentMethod, AssessmentQuestionHandler> = {
  choice: {
    build: (tx, userId, word) => buildQuestion(word, () => questionOptions(tx, userId, word)),
    card: (ref, question) => ({ ...ref, mode: "choice", options: readOptions(question.options) }),
    validateReveal: requireChoiceAnswer,
    judge(input, question) {
      if (input.action !== "answer") requireChoiceAnswer();
      validateStudyAnswer(input, readOptions(question.options), question.revealedAt);
      return isCorrectStudyAnswer(input, question.meaning);
    },
    matchesSubmission: (input, answer) => input.action === "answer" && input.answer === answer,
  },
  "self-assessment": {
    build: (_tx, _userId, word) => buildQuestion(word),
    card: (ref, question) => ({
      ...ref, mode: "self-assessment", ...(question.revealedAt ? revealedAnswer(question) : {}),
    }),
    validateReveal() {},
    judge(input, question) {
      validateStudyAnswer(input, [], question.revealedAt);
      return isCorrectStudyAnswer(input, question.meaning);
    },
    matchesSubmission: (input, answer) => input.action === "self-assess" && String(input.passed) === answer,
  },
};

export function assessmentQuestionHandler(method: AssessmentMethod): AssessmentQuestionHandler {
  return handlers[method];
}

export function storedAssessmentQuestionHandler(question: AssessmentQuestionSnapshot): AssessmentQuestionHandler {
  const method = question.assessmentMethod;
  if (method === null) return handlers[readOptions(question.options).length ? "choice" : "self-assessment"];
  if (method === "choice" || method === "self-assessment") return handlers[method];
  throw new LearningError(refreshLearningMessage);
}

export function buildAssessmentQuestion(
  tx: Prisma.TransactionClient, userId: string, word: AssessmentWord, method: AssessmentMethod,
): Promise<AssessmentQuestionBuild> {
  return assessmentQuestionHandler(method).build(tx, userId, word);
}

const temporaryDatabaseCodes = new Set(["P1001", "P1002", "P1008", "P1017", "P2024", "P2028", "P2034", "P2037"]);

export function isTemporaryQuestionError(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError) return temporaryDatabaseCodes.has(error.code);
  if (error instanceof Prisma.PrismaClientInitializationError) return temporaryDatabaseCodes.has(error.errorCode ?? "");
  return error instanceof Prisma.PrismaClientUnknownRequestError && /SQLITE_(BUSY|LOCKED)|database is locked/i.test(error.message);
}
