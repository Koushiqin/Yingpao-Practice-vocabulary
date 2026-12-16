import type { AnswerInput, AnswerResult, DailyLearningPlan, QuestionRef, RevealInput, RevealedAnswer, StudyCard } from "./learning-contract";

export type LearnRoundCursor = { sessionId: string; round: number; revision: number };

export type LearnRoundAction =
  | { action: "resume" | "continue-autonomous" }
  | ({ action: "visit"; itemId: string } & LearnRoundCursor)
  | ({ action: "retry-question"; roundQuestionId: string } & LearnRoundCursor)
  | ({ action: "start-test" | "continue" | "next-group" | "continue-autonomous" } & LearnRoundCursor)
  | RevealInput
  | AnswerInput;

type RoundProgress = LearnRoundCursor & {
  total: number;
  completed: number;
  todayLearned: number;
  dailyPlan: DailyLearningPlan;
};

export type RoundStudyCard = Pick<StudyCard, "wordId" | "spelling" | "phoneticUk" | "phoneticUs" | "annotations">
  & RevealedAnswer & { itemId: string };

export type RoundTestCard = QuestionRef & Pick<StudyCard, "wordId" | "spelling"> & (
  | { mode: "choice"; options: string[] }
  | ({ mode: "self-assessment" } & Partial<RevealedAnswer>)
);

export type LearnRoundState =
  | { phase: "empty"; dailyPlan: DailyLearningPlan }
  | { phase: "legacy"; sessionId: string }
  | (RoundProgress & { phase: "study"; card: RoundStudyCard; previousItemId: string | null;
      nextItemId: string | null; canStartTest: boolean; position: number; roundTotal: number })
  | (RoundProgress & { phase: "test"; card: RoundTestCard; position: number; roundTotal: number })
  | (RoundProgress & { phase: "question-unavailable"; roundQuestionId: string; canRetry: boolean;
      position: number; roundTotal: number })
  | (RoundProgress & { phase: "mistakes"; mistakes: (RevealedAnswer & { wordId: string; spelling: string })[] })
  | (RoundProgress & { phase: "complete" });

export type RoundAnswerFeedback = QuestionRef & {
  sessionId: string;
  round: number;
  position: number;
  correct: boolean;
};

export type LearnRoundResponse = (LearnRoundState
  | { phase: "replayed-answer"; result: AnswerResult; state?: LearnRoundState })
  & { answerFeedback?: RoundAnswerFeedback };
