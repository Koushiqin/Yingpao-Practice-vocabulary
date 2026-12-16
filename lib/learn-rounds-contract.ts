import type { AnswerInput, AnswerResult, DailyLearningPlan, QuestionRef, RevealInput, RevealedAnswer, StudyCard } from "./learning-contract";

export type LearnRoundCursor = { sessionId: string; round: number; revision: number };

export type QuestionRecovery = LearnRoundCursor & {
  roundQuestionId: string;
  candidateIndex: number;
  questionPause: "retry" | "later" | null;
  retryState: "unused" | "claimed" | "finished";
};

export function parseQuestionRecovery(value: unknown): QuestionRecovery | null {
  if (!value || typeof value !== "object") return null;
  const { sessionId, round, revision, roundQuestionId, candidateIndex, questionPause, retryState } = value as Record<string, unknown>;
  if (typeof sessionId !== "string" || !sessionId || typeof roundQuestionId !== "string" || !roundQuestionId
    || typeof round !== "number" || !Number.isSafeInteger(round) || round < 1
    || typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0
    || typeof candidateIndex !== "number" || !Number.isSafeInteger(candidateIndex) || candidateIndex < 0
    || (questionPause !== null && questionPause !== "retry" && questionPause !== "later")
    || (retryState !== "unused" && retryState !== "claimed" && retryState !== "finished")) return null;
  return { sessionId, round, revision, roundQuestionId, candidateIndex, questionPause, retryState };
}

export const fillAnswerMaxLength = 500;
export type FillSubmission = QuestionRef & { action: "fill-answer"; answerZh: string; answerEn?: string };
export type FillQuestionAction = FillSubmission | (QuestionRef & { action: "retry-grading" });
export type CheckQuestionAudio = QuestionRef & { action: "check-question-audio" };
export type PendingGradingCard = { status: "grading" | "retry"; answerZh: string; answerEn?: string };

export type LearnRoundAction =
  | { action: "resume" | "continue-autonomous" }
  | ({ action: "visit"; itemId: string } & LearnRoundCursor)
  | ({ action: "retry-question"; roundQuestionId: string } & LearnRoundCursor)
  | ({ action: "recover-question" } & QuestionRecovery)
  | ({ action: "start-test" | "continue" | "next-group" | "continue-autonomous" } & LearnRoundCursor)
  | RevealInput
  | AnswerInput
  | FillQuestionAction
  | CheckQuestionAudio;

type RoundProgress = LearnRoundCursor & {
  total: number;
  completed: number;
  todayLearned: number;
  dailyPlan: DailyLearningPlan;
};

export type RoundStudyCard = Pick<StudyCard, "wordId" | "spelling" | "phoneticUk" | "phoneticUs" | "annotations">
  & RevealedAnswer & { itemId: string; audioUrl?: string };

export type RoundTestCard = (QuestionRef & {
  mode: "audio-to-chinese-fill" | "audio-to-english-chinese-fill"; audioUrl: string; pendingGrading?: PendingGradingCard;
})
  | (QuestionRef & Pick<StudyCard, "wordId" | "spelling"> & (
  | { mode: "choice"; options: string[] }
  | { mode: "english-to-chinese-fill"; pendingGrading?: PendingGradingCard }
  | ({ mode: "self-assessment" } & Partial<RevealedAnswer>)
));

export type LearnRoundState =
  | { phase: "empty"; dailyPlan: DailyLearningPlan }
  | { phase: "legacy"; sessionId: string }
  | (RoundProgress & { phase: "study"; card: RoundStudyCard; previousItemId: string | null;
      nextItemId: string | null; canStartTest: boolean; position: number; roundTotal: number })
  | (RoundProgress & { phase: "test"; card: RoundTestCard; position: number; roundTotal: number })
  | (RoundProgress & { phase: "question-unavailable"; roundQuestionId: string; canRetry: boolean;
      position: number; roundTotal: number; questionRecovery?: QuestionRecovery })
  | (RoundProgress & { phase: "mistakes"; mistakes: (RevealedAnswer & { wordId: string; spelling: string })[] })
  | (RoundProgress & { phase: "complete" });

export type RoundAnsweredQuestion = QuestionRef & {
  sessionId: string;
  round: number;
};

export type RoundAnswerFeedback = RoundAnsweredQuestion & {
  position: number;
  correct: boolean;
};

export type LearnRoundResponse = (LearnRoundState
  | { phase: "replayed-answer"; result: AnswerResult; state?: LearnRoundState })
  & { answeredQuestion?: RoundAnsweredQuestion; answerFeedback?: RoundAnswerFeedback };
