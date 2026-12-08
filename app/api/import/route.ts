import { confirmImport, previewImport } from "../../../lib/import";
import { ImportError } from "../../../lib/import-file";
import { LearningError } from "../../../lib/sessions";

export async function POST(request: Request) {
  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  const book = form?.get("bookId");
  const name = form?.get("title");
  const bookId = typeof book === "string" ? book.trim() : "";
  const title = typeof name === "string" ? name.trim() : "";
  if (!(file instanceof File) || Boolean(bookId) === Boolean(title)) {
    return Response.json({ error: "请选择文件及一本目标词书，或填写新词书名称。" }, { status: 400 });
  }
  const target = bookId ? { bookId } : { title };
  try {
    if (form?.get("action") === "preview") return Response.json(await previewImport(file, target));
    const confirmationId = form?.get("confirmationId");
    if (form?.get("action") === "confirm" && typeof confirmationId === "string" && confirmationId) {
      return Response.json(await confirmImport(file, target, confirmationId));
    }
    return Response.json({ error: "无法识别导入操作。" }, { status: 400 });
  } catch (error) {
    if (error instanceof ImportError || error instanceof LearningError) {
      return Response.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }
}
