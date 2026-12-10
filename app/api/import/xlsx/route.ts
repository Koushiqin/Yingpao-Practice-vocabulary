import { ImportError } from "../../../../lib/import-error";
import { createXlsxPreview } from "../../../../lib/xlsx-preview";
import { xlsxTiming } from "../../../../lib/xlsx-timing";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const timing = xlsxTiming();
    const preview = await createXlsxPreview(request, timing.add);
    return Response.json(preview, { headers: timing.headers() });
  } catch (error) {
    if (error instanceof ImportError) return Response.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
