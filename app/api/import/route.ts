export function POST() {
  return Response.json({ error: "CSV 和 TXT 导入已停止，请使用 Excel 上传入口。" }, { status: 410 });
}
