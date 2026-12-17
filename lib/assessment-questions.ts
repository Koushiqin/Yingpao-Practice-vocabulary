import { Prisma, type StudyQuestion } from "@prisma/client";
import { assessmentCapabilities, isAssessmentMethod, type AssessmentMethod } from "./assessment-methods";
import { assessmentAudioUrl, readAssessmentAudio, TemporaryAssessmentAudioError } from "./assessment-audio";
import { readAcceptedMeaningsZh, readFixedChoice, type AssessmentBuildContext } from "./assessment-materials";
import type { RoundTestCard } from "./learn-rounds-contract";
import type { AnswerInput, QuestionRef, StudyCard } from "./learning-contract";
import { validateStudyAnswer } from "./learning";
import { questionContent, questionOptions, readOptions, revealedAnswer, type QuestionWord } from "./questions";
import { LearningError, refreshLearningMessage } from "./sessions";
import { isCorrectStudyAnswer } from "./study-rules";

export type AssessmentWord = QuestionWord;
export type AssessmentQuestionBuild =
  | { kind: "ready"; data: Omit<Prisma.StudyQuestionUncheckedCreateInput, "itemId"> }
  | { kind: "unavailable" };

export type RoundCardIdentity = QuestionRef & Pick<StudyCard, "wordId" | "spelling">;
export type AssessmentQuestionSnapshot = Pick<StudyQuestion, "assessmentMethod" | "options" | "revealedAt" | "meaning" | "explanation">;

type QuestionBuilder = {
  build(tx: Prisma.TransactionClient, userId: string, word: AssessmentWord, context?: AssessmentBuildContext): Promise<AssessmentQuestionBuild>;
};

type FillQuestionHandler = QuestionBuilder & {
  kind: "fill";
  requiresEnglish: boolean;
  card(ref: RoundCardIdentity, question: AssessmentQuestionSnapshot): Exclude<RoundTestCard, { mode: "choice" | "self-assessment" }>;
};

type SynchronousQuestionHandler = QuestionBuilder & {
  kind: "choice" | "self-assessment";
  card(ref: RoundCardIdentity, question: AssessmentQuestionSnapshot): RoundTestCard;
  validateReveal(question: AssessmentQuestionSnapshot): void;
  judge(input: AnswerInput, question: AssessmentQuestionSnapshot): boolean;
  matchesSubmission(input: AnswerInput, answer: string): boolean;
};

export type AssessmentQuestionHandler = FillQuestionHandler | SynchronousQuestionHandler;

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

async function buildFillQuestion(
  tx: Prisma.TransactionClient, word: AssessmentWord, context?: AssessmentBuildContext, audioAssetId?: string,
): Promise<AssessmentQuestionBuild> {
  if (!context?.source || !word.spelling.trim()) return { kind: "unavailable" };
  const acceptedMeaningsZh = await readAcceptedMeaningsZh(tx, context.source, word.id, word.meaningZh);
  return { kind: "ready", data: {
    ...questionContent(word), options: [], fillSnapshot: { word: word.spelling, acceptedMeaningsZh }, audioAssetId,
  } };
}

function audioFillHandler(mode: "audio-to-chinese-fill" | "audio-to-english-chinese-fill"): FillQuestionHandler {
  const { kind, requiresEnglish } = assessmentCapabilities(mode);
  return {
    kind, requiresEnglish,
    async build(tx, _userId, word, context) {
      const asset = await tx.assessmentAudioAsset.findUnique({ where: { wordId: word.id }, select: { id: true } });
      if (!asset) return { kind: "unavailable" };
      const audio = await readAssessmentAudio(asset.id);
      if (audio.kind === "temporary") throw new TemporaryAssessmentAudioError();
      if (audio.kind === "missing") return { kind: "unavailable" };
      return buildFillQuestion(tx, word, context, asset.id);
    },
    card: ({ questionId, submissionId }) => ({
      questionId, submissionId, mode, audioUrl: assessmentAudioUrl("question", questionId),
    }),
  };
}

const handlers: Record<AssessmentMethod, AssessmentQuestionHandler> = {
  "audio-to-chinese-fill": audioFillHandler("audio-to-chinese-fill"),
  "audio-to-english-chinese-fill": audioFillHandler("audio-to-english-chinese-fill"),
  choice: {
    kind: assessmentCapabilities("choice").kind,
    async build(tx, userId, word, context) {
      if (context?.choicePolicy !== "fixed") return buildQuestion(word, () => questionOptions(tx, userId, word));
      const fixed = context.source && await readFixedChoice(tx, context.source, word.id);
      if (!fixed) return { kind: "unavailable" };
      return { kind: "ready", data: {
        ...questionContent(word), meaning: fixed.answer, options: fixed.options, assessmentFixedChoice: true,
      } };
    },
    card: (ref, question) => ({ ...ref, mode: "choice", options: readOptions(question.options) }),
    validateReveal: requireChoiceAnswer,
    judge(input, question) {
      if (input.action !== "answer") requireChoiceAnswer();
      validateStudyAnswer(input, readOptions(question.options), question.revealedAt);
      return isCorrectStudyAnswer(input, question.meaning);
    },
    matchesSubmission: (input, answer) => input.action === "answer" && input.answer === answer,
  },
  "english-to-chinese-fill": {
    kind: assessmentCapabilities("english-to-chinese-fill").kind,
    requiresEnglish: assessmentCapabilities("english-to-chinese-fill").requiresEnglish,
    build: (tx, _userId, word, context) => buildFillQuestion(tx, word, context),
    card: (ref) => ({ ...ref, mode: "english-to-chinese-fill" }),
  },
  "self-assessment": {
    kind: assessmentCapabilities("self-assessment").kind,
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
  if (isAssessmentMethod(method)) return handlers[method];
  throw new LearningError(refreshLearningMessage);
}

export function buildAssessmentQuestion(
  tx: Prisma.TransactionClient, userId: string, word: AssessmentWord, method: AssessmentMethod, context?: AssessmentBuildContext,
): Promise<AssessmentQuestionBuild> {
  return assessmentQuestionHandler(method).build(tx, userId, word, context);
}

const temporaryDatabaseCodes = new Set(["P1001", "P1002", "P1008", "P1017", "P2024", "P2028", "P2034", "P2037"]);

export function isTemporaryQuestionError(error: unknown): boolean {
  if (error instanceof TemporaryAssessmentAudioError) return true;
  if (error instanceof Prisma.PrismaClientKnownRequestError) return temporaryDatabaseCodes.has(error.code);
  if (error instanceof Prisma.PrismaClientInitializationError) return temporaryDatabaseCodes.has(error.errorCode ?? "");
  return error instanceof Prisma.PrismaClientUnknownRequestError && /SQLITE_(BUSY|LOCKED)|database is locked/i.test(error.message);
}
