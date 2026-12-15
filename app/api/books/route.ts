import { addBookWord, bookPageNumber, createBook, getBook, getBookUnits, renameBook, setBookEnabled } from "../../../lib/books";
import { withStudent } from "../../../lib/student-identity";
import { LearningError } from "../../../lib/sessions";
import { removeFromCustomBook } from "../../../lib/word-maintenance";

export function GET(request: Request) {
  return withStudent(request, userId => getBookRequest(request, userId));
}

async function getBookRequest(request: Request, userId: string) {
  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");
  if (!id) return Response.json({ error: "请选择词书。" }, { status: 400 });
  const page = bookPageNumber(searchParams.get("page"));
  const book = await getBook(userId, id, page, { ungroupedOnly: searchParams.get("view") === "ungrouped" });
  if (!book || page > book.pageCount) return Response.json({ error: "找不到词书页面。" }, { status: 404 });
  if (searchParams.get("view") === "units") return Response.json({ ...book, units: await getBookUnits(userId, id) });
  return Response.json(book);
}

export function POST(request: Request) {
  return withStudent(request, userId => postBookRequest(request, userId));
}

async function postBookRequest(request: Request, userId: string) {
  const data = await request.json().catch(() => null);
  if (data?.action === "create") {
    if (typeof data.title !== "string" || !data.title.trim()) {
      return Response.json({ error: "请输入词书名称。" }, { status: 400 });
    }
    return Response.json(await createBook(userId, data.title.trim()), { status: 201 });
  }
  if (data?.action === "rename") {
    const { bookId, title } = data;
    if (typeof bookId !== "string" || !bookId.trim() || typeof title !== "string" || !title.trim()) {
      return Response.json({ error: "请选择词书并输入词书名称。" }, { status: 400 });
    }
    const book = await renameBook(userId, bookId, title.trim());
    if (!book) return Response.json({ error: "找不到自建词书。" }, { status: 404 });
    return Response.json(book);
  }
  if (data?.action === "add-word") {
    const { bookId, spelling, meaning, meaningZh, meaningEn } = data;
    if (typeof bookId !== "string" || !bookId || typeof spelling !== "string" || !spelling.trim()) {
      return Response.json({ error: "请输入单词和释义。" }, { status: 400 });
    }
    const bilingual = meaningZh !== undefined || meaningEn !== undefined;
    const zh = typeof meaningZh === "string" ? meaningZh.trim() : "";
    const en = typeof meaningEn === "string" ? meaningEn.trim() : "";
    const primary = bilingual ? zh || en : typeof meaning === "string" ? meaning.trim() : "";
    if (!primary || (bilingual && (
      (meaningZh !== undefined && typeof meaningZh !== "string")
      || (meaningEn !== undefined && typeof meaningEn !== "string")
    ))) {
      return Response.json({ error: "请填写中文解释或英文解释。" }, { status: 400 });
    }
    const result = await addBookWord(userId, bookId, {
      spelling: spelling.trim(), meaning: primary, meaningZh: zh || null, meaningEn: en || null,
    });
    if (!result) return Response.json({ error: "找不到自建词书。" }, { status: 404 });
    return Response.json(result, { status: result.added ? 201 : 200 });
  }
  if (data?.action === "set-enabled") {
    const { bookId, enabled } = data;
    if (typeof bookId !== "string" || !bookId || typeof enabled !== "boolean") {
      return Response.json({ error: "请选择词书和启用状态。" }, { status: 400 });
    }
    const result = await setBookEnabled(userId, bookId, enabled);
    if (!result) return Response.json({ error: "找不到词书。" }, { status: 404 });
    return Response.json(result);
  }
  return Response.json({ error: "无法识别词书操作。" }, { status: 400 });
}

export function DELETE(request: Request) {
  return withStudent(request, userId => deleteBookRequest(request, userId));
}

async function deleteBookRequest(request: Request, userId: string) {
  const { searchParams } = new URL(request.url);
  const bookId = searchParams.get("id");
  const wordId = searchParams.get("wordId");
  const unitId = searchParams.get("unitId");
  if (unitId !== null && (!wordId || !unitId)) return Response.json({ error: "请选择单元和词条。" }, { status: 400 });
  if (!bookId || wordId === "") return Response.json({ error: "请选择要整理的词书或词条。" }, { status: 400 });
  try {
    return Response.json(await removeFromCustomBook(userId, bookId, wordId ?? undefined, unitId ?? undefined));
  } catch (error) {
    if (error instanceof LearningError) return Response.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
