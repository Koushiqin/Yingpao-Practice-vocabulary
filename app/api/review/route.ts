import { handleStudyRequest } from "../../../lib/study-request";

export function POST(request: Request) {
  return handleStudyRequest(request, "REVIEW");
}
