import { handleStudyRequest } from "../../../lib/study-request";
import { reviewSummary } from "../../../lib/review";

export async function GET() {
  const { pending } = await reviewSummary();
  return Response.json({ pending }, { headers: { "Cache-Control": "no-store" } });
}

export function POST(request: Request) {
  return handleStudyRequest(request, "REVIEW");
}
