import { learnedQuery, listLearnedWords } from "../../../lib/learned";
import { withStudent } from "../../../lib/student-identity";

export function GET(request: Request) {
  return withStudent(request, async (userId) => {
    const query = learnedQuery(new URL(request.url).searchParams);
    return Response.json(await listLearnedWords(userId, query));
  });
}
