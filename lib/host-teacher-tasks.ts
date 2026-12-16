import { AsyncLocalStorage } from "node:async_hooks";
import type { TeacherTaskInput } from "./teacher-tasks";
import { normalizeAssessmentMethods } from "./assessment-methods";

type HostTeacherTaskAuthorizer = (request: Request) => Promise<boolean>;
const hostAuthorizers = new AsyncLocalStorage<HostTeacherTaskAuthorizer>();

export function withHostTeacherTaskAuthorizer<T>(authorize: HostTeacherTaskAuthorizer, work: () => T): T {
  return hostAuthorizers.run(authorize, work);
}

export async function isAuthorizedHostTeacherTask(request: Request): Promise<boolean> {
  return (await hostAuthorizers.getStore()?.(request)) === true;
}

export function readHostTeacherTask(body: unknown): TeacherTaskInput | null {
  if (body === null || typeof body !== "object" || Array.isArray(body)) return null;
  const { taskId, bookId, version, publishedAt, startDay, startPosition, wordCount, plannedDays, studentIds, assessmentMethods } =
    body as Record<string, unknown>;
  if (typeof taskId !== "string" || typeof bookId !== "string" || typeof version !== "string"
    || typeof publishedAt !== "string" || typeof startDay !== "string" || typeof startPosition !== "number"
    || typeof wordCount !== "number" || typeof plannedDays !== "number"
    || !Array.isArray(studentIds) || !studentIds.every((id): id is string => typeof id === "string")) {
    return null;
  }
  return {
    taskId, bookId, version, publishedAt, startDay, startPosition, wordCount, plannedDays, studentIds,
    assessmentMethods: normalizeAssessmentMethods(assessmentMethods),
  };
}
