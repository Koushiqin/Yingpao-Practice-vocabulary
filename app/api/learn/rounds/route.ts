import { withStudent } from "../../../../lib/student-identity";
import { isTemporaryQuestionError } from "../../../../lib/assessment-questions";
import { parseQuestionRecovery, type LearnRoundAction } from "../../../../lib/learn-rounds-contract";
import { runLearnRound } from "../../../../lib/learn-rounds";
import { LearningError } from "../../../../lib/sessions";

function actionFrom(value: unknown): LearnRoundAction | null {
  if (!value || typeof value !== "object" || !("action" in value)) return null;
  const { action } = value;
  if (action === "resume") return { action };
  if (action === "recover-question") {
    const recovery = parseQuestionRecovery(value);
    return recovery && { action, ...recovery };
  }
  if (action === "continue-autonomous" && !("sessionId" in value)) return { action };

  if (action === "visit" || action === "start-test" || action === "continue" || action === "next-group"
    || action === "continue-autonomous" || action === "retry-question") {
    if (!("sessionId" in value) || typeof value.sessionId !== "string" || !value.sessionId
      || !("round" in value) || typeof value.round !== "number" || !Number.isSafeInteger(value.round) || value.round < 1
      || !("revision" in value) || typeof value.revision !== "number" || !Number.isSafeInteger(value.revision) || value.revision < 0) {
      return null;
    }
    const cursor = { sessionId: value.sessionId, round: value.round, revision: value.revision };
    if (action === "retry-question") {
      return "roundQuestionId" in value && typeof value.roundQuestionId === "string" && value.roundQuestionId
        ? { action, ...cursor, roundQuestionId: value.roundQuestionId } : null;
    }
    if (action !== "visit") return { action, ...cursor };
    return "itemId" in value && typeof value.itemId === "string" && value.itemId
      ? { action, ...cursor, itemId: value.itemId } : null;
  }

  if (!("questionId" in value) || typeof value.questionId !== "string" || !value.questionId
    || !("submissionId" in value) || typeof value.submissionId !== "string" || !value.submissionId) return null;
  const ref = { questionId: value.questionId, submissionId: value.submissionId };
  if (action === "check-question-audio") return { action, ...ref };
  if (action === "fill-answer" && "answerZh" in value && typeof value.answerZh === "string" && value.answerZh.trim()) {
    if ("answerEn" in value) {
      return typeof value.answerEn === "string" ? { action, ...ref, answerZh: value.answerZh, answerEn: value.answerEn } : null;
    }
    return { action, ...ref, answerZh: value.answerZh };
  }
  if (action === "retry-grading") return { action, ...ref };
  if (action === "reveal") return { action, ...ref };
  if (action === "answer" && "answer" in value && typeof value.answer === "string") {
    return { action, ...ref, answer: value.answer };
  }
  if (action === "self-assess" && "passed" in value && typeof value.passed === "boolean") {
    return { action, ...ref, passed: value.passed };
  }
  return null;
}

async function handleRound(request: Request, userId: string) {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return Response.json({ message: "请发送 JSON 请求。" }, { status: 415 });
  }
  const input = actionFrom(await request.json().catch(() => null));
  if (!input) return Response.json({ message: "请求无效。" }, { status: 400 });
  try {
    return Response.json(await runLearnRound(userId, input));
  } catch (error) {
    if (error instanceof LearningError) {
      return Response.json({ message: error.message, code: error.code }, { status: error.status });
    }
    throw error;
  }
}

export async function POST(request: Request) {
  try {
    return await withStudent(request, (userId) => handleRound(request, userId));
  } catch (error) {
    if (isTemporaryQuestionError(error)) {
      return Response.json({ message: "暂时无法出题，请稍后继续" }, { status: 503 });
    }
    throw error;
  }
}
