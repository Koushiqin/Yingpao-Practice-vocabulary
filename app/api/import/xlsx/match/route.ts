import { emptyMatch, matchPreviewRows } from "../../../../../lib/xlsx-match";

export async function GET(request: Request) {
  const spelling = new URL(request.url).searchParams.get("spelling")?.trim();
  if (!spelling || [...spelling].length > 50) {
    return Response.json({ error: "请输入 1 至 50 个字符的拼写。" }, { status: 400 });
  }
  const [match] = await matchPreviewRows([{ spelling, ...emptyMatch }]);
  return Response.json({ phoneticUk: match.phoneticUk, phoneticUs: match.phoneticUs, meaningZh: match.meaningZh, meaningEn: match.meaningEn });
}
