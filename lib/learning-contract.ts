export type QuestionRef = { questionId: string; submissionId: string };

export type StudyCard = QuestionRef & {
  wordId: string;
  spelling: string;
  annotations: { start: number; end: number; kind: "PREFIX" | "ROOT" | "SUFFIX"; explanation: string }[];
} & (
  | { mode: "choice"; meaning: string; options: string[] }
  | { mode: "self-assessment"; meaning: string | null; options: [] }
);

export type LearningState = {
  sessionId: string | null;
  total: number;
  completed: number;
  todayLearned: number;
  card: StudyCard | null;
  reviewComplete?: boolean;
};

export function reviewEmptyMessage(complete: boolean) {
  return complete ? "今日复习计划已完成" : "暂无待复习词";
}

export type RevealInput = QuestionRef & { action: "reveal" };
export type AnswerInput = QuestionRef & (
  | { action: "answer"; answer: string }
  | { action: "self-assess"; passed: boolean }
);

export type AnswerResult = {
  correct: boolean;
  meaning: string;
  firstLearnedAt: string | null;
  dueOn: string | null;
  todayLearned: number;
  completed: number;
  finished: boolean;
};

export const studyCapacityRange = { min: 1, max: 100 } as const;

export type StudyCapacities = { learnCapacity: number; reviewCapacity: number };

export const maxDailyGoal = 2_147_483_647;

export type DailyGoalSetting = { goal: number };
