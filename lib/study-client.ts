import type { StudyKind } from "@prisma/client";
import type { LearnRoundAction } from "./learn-rounds-contract";
import type { AnswerInput, RevealInput } from "./learning-contract";

type StudyRequest =
  | AnswerInput
  | RevealInput
  | { action: "start" }
  | { action: "resume-legacy"; sessionId: string }
  | { action: "end"; kind: StudyKind; sessionId: string }
  | { action: "capacity"; kind: StudyKind; capacity: number }
  | { action: "daily-goal"; goal: number };

export class StudyRequestError extends Error {
  constructor(message: string, readonly code?: string, readonly status?: number) {
    super(message);
  }
}

export async function postStudy<T>(endpoint: string, input: StudyRequest | LearnRoundAction): Promise<T> {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new StudyRequestError(error?.message ?? "学习请求失败，请重试。", error?.code, response.status);
  }
  return response.json();
}
