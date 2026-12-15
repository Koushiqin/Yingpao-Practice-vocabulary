import { handleStudyRequest } from "../../../lib/study-request";
import { reviewSummary } from "../../../lib/review";
import { withStudent } from "../../../lib/student-identity";

export function GET(request: Request) {
  return withStudent(request, async userId => {
    const { pending } = await reviewSummary(userId);
    return Response.json({ pending });
  });
}

export function POST(request: Request) {
  return handleStudyRequest(request, "REVIEW");
}
