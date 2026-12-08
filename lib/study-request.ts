import type { StudyKind } from "@prisma/client";
import { startLearning, submitLearningAnswer } from "./learning";
import { LearningError } from "./sessions";

export async function handleStudyRequest(request: Request, kind: StudyKind) {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return Response.json({ message: "请发送 JSON 请求。" }, { status: 415 });
  }
  const payload: unknown = await request.json().catch(() => null);
  if (!payload || typeof payload !== "object" || !("action" in payload)) {
    return Response.json({ message: "请求无效。" }, { status: 400 });
  }

  try {
    if (payload.action === "start") return Response.json(await startLearning(kind));
    if (
      payload.action === "answer" &&
      "questionId" in payload && typeof payload.questionId === "string" &&
      "submissionId" in payload && typeof payload.submissionId === "string" &&
      "answer" in payload && typeof payload.answer === "string"
    ) {
      return Response.json(await submitLearningAnswer({
        action: "answer",
        questionId: payload.questionId,
        submissionId: payload.submissionId,
        answer: payload.answer,
      }, kind));
    }
    return Response.json({ message: "请求无效。" }, { status: 400 });
  } catch (error) {
    if (error instanceof LearningError) return Response.json({ message: error.message }, { status: error.status });
    throw error;
  }
}
