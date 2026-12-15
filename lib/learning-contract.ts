export type QuestionRef = { questionId: string; submissionId: string };

export type StudyExample = { sentence: string; translation?: string };
export type StudyExplanation = { meaningZh?: string; meaningEn?: string; examples: StudyExample[] };
export type RevealedAnswer = { meaning: string; explanation?: StudyExplanation };

export type StudyCard = QuestionRef & {
  wordId: string;
  spelling: string;
  phoneticUk?: string;
  phoneticUs?: string;
  annotations: { start: number; end: number; kind: "PREFIX" | "ROOT" | "SUFFIX"; explanation: string }[];
} & (
  | { mode: "choice"; meaning: string; options: string[] }
  | { mode: "self-assessment"; meaning: string | null; explanation?: StudyExplanation; options: [] }
);

export type LearningState = {
  sessionId: string | null;
  total: number;
  completed: number;
  todayLearned: number;
  card: StudyCard | null;
  reviewComplete?: boolean;
  dailyPlan?: DailyLearningPlan;
};

export function reviewEmptyMessage(complete: boolean) {
  return complete ? "今日复习计划已完成" : "暂无待复习词";
}

export type RevealInput = QuestionRef & { action: "reveal" };
export type AnswerInput = QuestionRef & (
  | { action: "answer"; answer: string }
  | { action: "self-assess"; passed: boolean }
);

export type AnswerResult = RevealedAnswer & {
  correct: boolean;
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

export type DailyLearningPlan = {
  status: "pending" | "complete" | "no-plan" | "insufficient";
  autonomousGoal: number | null;
  autonomousPassed: number;
  canContinueAutonomous: boolean;
};
