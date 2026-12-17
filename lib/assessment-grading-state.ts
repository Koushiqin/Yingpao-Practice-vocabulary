import { randomUUID } from "node:crypto";
import type { PendingAssessmentGrading, Prisma } from "@prisma/client";
import type { ChineseGradeInput, ChineseGradeResult } from "./assessment-grading";

const gradingLeaseMs = 30_000;

export type FillGradingCompletion = { claimId: string; result: ChineseGradeResult };

export type FillGradingContext = {
  questionId: string;
  snapshot: Omit<ChineseGradeInput, "studentAnswerZh">;
  requiresEnglish: boolean;
  answerZh: string;
  answerEn: string | null;
  pendingGrading: PendingAssessmentGrading | null;
  operation: "submit" | "retry";
  now: Date;
  completion?: FillGradingCompletion;
};

export type FillGradingOutcome =
  | { kind: "reread" }
  | { kind: "claimed"; claimId: string; gradingInput: ChineseGradeInput }
  | { kind: "judged"; correct: boolean };

export async function advanceFillGrading(
  tx: Prisma.TransactionClient, input: FillGradingContext,
): Promise<FillGradingOutcome> {
  const { questionId, snapshot, requiresEnglish, answerZh, answerEn, pendingGrading, operation, now, completion } = input;
  if (completion) {
    if (pendingGrading?.claimId !== completion.claimId) return { kind: "reread" };
    const { result } = completion;
    if (result.kind !== "graded") {
      await tx.pendingAssessmentGrading.update({ where: { questionId }, data: { failure: result.kind } });
      return { kind: "reread" };
    }
    // The caller settles this verdict in the same transaction as the deletion.
    await tx.pendingAssessmentGrading.delete({ where: { questionId } });
    return { kind: "judged", correct: result.correct };
  }

  if (pendingGrading && (operation === "submit" || (!pendingGrading.failure && pendingGrading.claimExpiresAt > now))) {
    return { kind: "reread" };
  }
  if (requiresEnglish && answerEn?.trim() !== snapshot.word) return { kind: "judged", correct: false };
  if (!pendingGrading && snapshot.acceptedMeaningsZh.includes(answerZh.trim())) return { kind: "judged", correct: true };

  const claimId = randomUUID();
  const lease = { claimId, claimExpiresAt: new Date(now.getTime() + gradingLeaseMs), failure: null };
  await tx.pendingAssessmentGrading.upsert({
    where: { questionId },
    create: { questionId, answerZh, answerEn, ...lease },
    update: lease,
  });
  return { kind: "claimed", claimId, gradingInput: { ...snapshot, studentAnswerZh: answerZh } };
}
