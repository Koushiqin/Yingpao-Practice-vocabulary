import { confirmXlsx } from "../../../../../lib/xlsx-confirm";
import { readConfirmRequest } from "../../../../../lib/xlsx-preview-limits";
import { ImportError } from "../../../../../lib/import-error";
import { withStudent } from "../../../../../lib/student-identity";
import { xlsxTiming } from "../../../../../lib/xlsx-timing";

export function POST(request: Request) {
  return withStudent(request, userId => confirmRequest(request, userId));
}

async function confirmRequest(request: Request, userId: string) {
  try {
    const timing = xlsxTiming();
    const start = performance.now();
    const bytes = await readConfirmRequest(request);
    timing.add("read", performance.now() - start);
    const result = await confirmXlsx(userId, JSON.parse(bytes.toString("utf8")), timing.add);
    return Response.json(result, { headers: timing.headers() });
  } catch (error) {
    if (error instanceof ImportError) return Response.json({ error: error.message }, { status: error.status });
    if (error instanceof SyntaxError) return Response.json({ error: "草稿格式无效。" }, { status: 400 });
    throw error;
  }
}
