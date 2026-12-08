import { addDemoBookWord, bookPageNumber, createDemoBook, getDemoBook, setDemoBookEnabled } from "../../../lib/books";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");
  if (!id) return Response.json({ error: "请选择词书。" }, { status: 400 });
  const page = bookPageNumber(searchParams.get("page"));
  const book = await getDemoBook(id, page);
  if (!book || page > book.pageCount) return Response.json({ error: "找不到词书页面。" }, { status: 404 });
  return Response.json(book);
}

export async function POST(request: Request) {
  const data = await request.json().catch(() => null);
  if (data?.action === "create") {
    if (typeof data.title !== "string" || !data.title.trim()) {
      return Response.json({ error: "请输入词书名称。" }, { status: 400 });
    }
    return Response.json(await createDemoBook(data.title.trim()), { status: 201 });
  }
  if (data?.action === "add-word") {
    const { bookId, spelling, meaning } = data;
    if (typeof bookId !== "string" || !bookId || typeof spelling !== "string" || !spelling.trim()
      || typeof meaning !== "string" || !meaning.trim()) {
      return Response.json({ error: "请输入单词和释义。" }, { status: 400 });
    }
    const result = await addDemoBookWord(bookId, spelling.trim(), meaning.trim());
    if (!result) return Response.json({ error: "找不到自建词书。" }, { status: 404 });
    return Response.json(result, { status: result.added ? 201 : 200 });
  }
  if (data?.action === "set-enabled") {
    const { bookId, enabled } = data;
    if (typeof bookId !== "string" || !bookId || typeof enabled !== "boolean") {
      return Response.json({ error: "请选择词书和启用状态。" }, { status: 400 });
    }
    const result = await setDemoBookEnabled(bookId, enabled);
    if (!result) return Response.json({ error: "找不到词书。" }, { status: 404 });
    return Response.json(result);
  }
  return Response.json({ error: "无法识别词书操作。" }, { status: 400 });
}
