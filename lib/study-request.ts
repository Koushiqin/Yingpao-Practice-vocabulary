import type { StudyKind } from "@prisma/client";
import { revealLearningAnswer, startLearning, submitLearningAnswer } from "./learning";
import { LearningError } from "./sessions";
import { withStudent } from "./student-identity";

export function handleStudyRequest(request: Request, kind: StudyKind) {
  return withStudent(request, (userId) => handleStudyAction(request, kind, userId));
}

async function handleStudyAction(request: Request, kind: StudyKind, userId: string) {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return Response.json({ message: "请发送 JSON 请求。" }, { status: 415 });
  }
  const payload: unknown = await request.json().catch(() => null);
  if (!payload || typeof payload !== "object" || !("action" in payload)) {
    return Response.json({ message: "请求无效。" }, { status: 400 });
  }

  try {
    if (payload.action === "start") return Response.json(await startLearning(userId, kind));
    if (kind === "LEARN" && payload.action === "resume-legacy" && "sessionId" in payload &&
      typeof payload.sessionId === "string" && payload.sessionId) {
      return Response.json(await startLearning(userId, kind, payload.sessionId));
    }
    if (
      "questionId" in payload && typeof payload.questionId === "string" &&
      "submissionId" in payload && typeof payload.submissionId === "string"
    ) {
      const question = { questionId: payload.questionId, submissionId: payload.submissionId };
      if (payload.action === "reveal") return Response.json(await revealLearningAnswer(userId, question, kind));
      if (payload.action === "answer" && "answer" in payload && typeof payload.answer === "string") {
        return Response.json(await submitLearningAnswer(userId, { ...question, action: "answer", answer: payload.answer }, kind));
      }
      if (payload.action === "self-assess" && "passed" in payload && typeof payload.passed === "boolean") {
        return Response.json(await submitLearningAnswer(userId, { ...question, action: "self-assess", passed: payload.passed }, kind));
      }
    }
    return Response.json({ message: "请求无效。" }, { status: 400 });
  } catch (error) {
    if (error instanceof LearningError) {
      return Response.json({ message: error.message, code: error.code }, { status: error.status });
    }
    throw error;
  }
}
