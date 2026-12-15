import { withStudent } from "../../../../../lib/student-identity";
import { emptyMatch, matchPreviewRows } from "../../../../../lib/xlsx-match";

export function GET(request: Request) {
  return withStudent(request, () => matchRequest(request));
}

async function matchRequest(request: Request) {
  const spelling = new URL(request.url).searchParams.get("spelling")?.trim();
  if (!spelling || [...spelling].length > 50) {
    return Response.json({ error: "请输入 1 至 50 个字符的拼写。" }, { status: 400 });
  }
  const [match] = await matchPreviewRows([{ spelling, ...emptyMatch }]);
  return Response.json({ phoneticUk: match.phoneticUk, phoneticUs: match.phoneticUs, meaningZh: match.meaningZh, meaningEn: match.meaningEn });
}
