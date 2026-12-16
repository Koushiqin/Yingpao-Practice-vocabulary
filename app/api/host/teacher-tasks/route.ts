import { isAuthorizedHostTeacherTask, readHostTeacherTask } from "../../../../lib/host-teacher-tasks";
import { InvalidTeacherTaskError } from "../../../../lib/teacher-task-range";
import { syncTeacherTask, TeacherTaskConflictError } from "../../../../lib/teacher-tasks";

export async function POST(request: Request) {
  if (!await isAuthorizedHostTeacherTask(request)) {
    return Response.json({ message: "请通过已授权的学习系统发布任务。" }, { status: 401 });
  }
  try {
    const input = readHostTeacherTask(await request.json().catch(() => null));
    if (!input) return Response.json({ message: "任务同步内容无效。" }, { status: 400 });
    return Response.json(await syncTeacherTask(input));
  } catch (error) {
    if (error instanceof InvalidTeacherTaskError) return Response.json({ message: error.message }, { status: 400 });
    if (error instanceof TeacherTaskConflictError) return Response.json({ message: error.message }, { status: 409 });
    throw error;
  }
}
