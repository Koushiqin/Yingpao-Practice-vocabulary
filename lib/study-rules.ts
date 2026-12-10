import type { AnswerInput } from "./learning-contract";
import { learningDay } from "./learning-day";
import { shuffle } from "./shuffle";

const reviewIntervals = [1, 2, 4, 7, 15];

export function sampleNewWords<T extends { id: string }>(
  words: T[],
  capacity: number,
  shuffleWords: (words: T[]) => T[] = shuffle,
): T[] {
  return shuffleWords([...words]).slice(0, capacity);
}

export function isCorrectStudyAnswer(input: AnswerInput, expectedMeaning: string): boolean {
  return input.action === "self-assess" ? input.passed : input.answer === expectedMeaning;
}

export function nextPassedReview(
  progress: { stage: number; pendingRetest: boolean },
  now: Date,
): { stage: number; pendingRetest: false; dueOn: string | null } {
  const stage = progress.pendingRetest ? 0 : progress.stage + 1;
  const interval = reviewIntervals[stage];
  return { stage, pendingRetest: false, dueOn: interval === undefined ? null : learningDay(now, interval) };
}
