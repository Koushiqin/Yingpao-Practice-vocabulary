import { endStudySession, LearningError, readStudyCapacities, setStudyCapacity } from "../../../lib/sessions";
import { setDailyGoal } from "../../../lib/statistics";
import { withStudent } from "../../../lib/student-identity";

export function GET(request?: Request) {
  return withStudent(request, async (userId) => Response.json(await readStudyCapacities(userId)));
}

export function POST(request: Request) {
  return withStudent(request, (userId) => handleSessionAction(request, userId));
}

async function handleSessionAction(request: Request, userId: string) {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return Response.json({ message: "请发送 JSON 请求。" }, { status: 415 });
  }
  const payload: unknown = await request.json().catch(() => null);
  if (!payload || typeof payload !== "object" || !("action" in payload)) {
    return Response.json({ message: "请求无效。" }, { status: 400 });
  }

  try {
    if (payload.action === "daily-goal") {
      return Response.json(await setDailyGoal(userId, "goal" in payload ? payload.goal : undefined));
    }
    if (!("kind" in payload) || (payload.kind !== "LEARN" && payload.kind !== "REVIEW")) {
      return Response.json({ message: "请求无效。" }, { status: 400 });
    }
    if (payload.action === "end" && "sessionId" in payload && typeof payload.sessionId === "string" && payload.sessionId) {
      return Response.json(await endStudySession(userId, payload.kind, payload.sessionId));
    }
    if (payload.action === "capacity") {
      return Response.json(await setStudyCapacity(userId, payload.kind, "capacity" in payload ? payload.capacity : undefined));
    }
    return Response.json({ message: "请求无效。" }, { status: 400 });
  } catch (error) {
    if (error instanceof LearningError) return Response.json({ message: error.message }, { status: error.status });
    throw error;
  }
}
