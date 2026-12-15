import { ImportError } from "../../../../lib/import-error";
import { withStudent } from "../../../../lib/student-identity";
import { createXlsxPreview } from "../../../../lib/xlsx-preview";
import { xlsxTiming } from "../../../../lib/xlsx-timing";

export const runtime = "nodejs";

export function POST(request: Request) {
  return withStudent(request, userId => previewRequest(request, userId));
}

async function previewRequest(request: Request, userId: string) {
  try {
    const timing = xlsxTiming();
    const preview = await createXlsxPreview(userId, request, timing.add);
    return Response.json(preview, { headers: timing.headers() });
  } catch (error) {
    if (error instanceof ImportError) return Response.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
