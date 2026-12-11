import { addSystemWord, searchSystemWords } from "../../../lib/words";
import { editCustomMeaning } from "../../../lib/word-maintenance";
import { LearningError } from "../../../lib/sessions";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const bookId = params.get("bookId")?.trim();
  if (bookId === "") return Response.json({ error: "请选择自建词书。" }, { status: 400 });
  const result = await searchSystemWords(params, bookId);
  if (!result) return Response.json({ error: "找不到自建词书。" }, { status: 404 });
  return Response.json(result);
}

export async function POST(request: Request) {
  const data = await request.json().catch(() => null);
  if (typeof data?.bookId !== "string" || !data.bookId || typeof data.wordId !== "string" || !data.wordId) {
    return Response.json({ error: "请选择自建词书和系统词条。" }, { status: 400 });
  }
  const result = await addSystemWord(data.bookId, data.wordId);
  if (!result) return Response.json({ error: "找不到自建词书或系统词条。" }, { status: 404 });
  return Response.json(result, { status: result.added ? 201 : 200 });
}

export async function PATCH(request: Request) {
  const data = await request.json().catch(() => null);
  if (typeof data?.wordId !== "string" || !data.wordId) {
    return Response.json({ error: "请选择词条并输入释义。" }, { status: 400 });
  }
  const { meaning, meaningZh, meaningEn } = data;
  const bilingual = meaningZh !== undefined || meaningEn !== undefined;
  if (bilingual && (meaning !== undefined || typeof meaningZh !== "string" || typeof meaningEn !== "string"
    || !(meaningZh.trim() || meaningEn.trim()))) {
    return Response.json({ error: "请填写中文解释或英文解释。" }, { status: 400 });
  }
  if (!bilingual && (typeof meaning !== "string" || !meaning.trim())) {
    return Response.json({ error: "请选择词条并输入释义。" }, { status: 400 });
  }
  try {
    return Response.json(await editCustomMeaning(data.wordId, bilingual
      ? { meaningZh: meaningZh.trim() || null, meaningEn: meaningEn.trim() || null }
      : meaning.trim()));
  } catch (error) {
    if (error instanceof LearningError) return Response.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
