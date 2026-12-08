import { learnedQuery, listLearnedWords } from "../../../lib/learned";

export async function GET(request: Request) {
  return Response.json(await listLearnedWords(learnedQuery(new URL(request.url).searchParams)));
}
