export type StudyCard = {
  wordId: string;
  spelling: string;
  meaning: string;
  annotations: { start: number; end: number; kind: "PREFIX" | "ROOT" | "SUFFIX"; explanation: string }[];
  questionId: string;
  submissionId: string;
  options: string[];
};

export type LearningState = {
  sessionId: string | null;
  total: number;
  completed: number;
  todayLearned: number;
  card: StudyCard | null;
};

export type AnswerInput = {
  action: "answer";
  questionId: string;
  submissionId: string;
  answer: string;
};

export type AnswerResult = {
  correct: boolean;
  meaning: string;
  firstLearnedAt: string | null;
  dueOn: string | null;
  todayLearned: number;
  completed: number;
  finished: boolean;
};
