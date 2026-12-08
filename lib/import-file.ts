import { csvHeader } from "./import-contract";

export class ImportError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

const maxBytes = 1024 * 1024;
const maxRows = 1000;
type ImportRecord = { line: number; fields: string[]; malformed?: boolean };

function assertRowLimit(count: number) {
  if (count > maxRows) throw new ImportError("文件最多可导入 1,000 条数据，请拆分后再试。", 413);
}

function csvRecords(text: string) {
  const records: ImportRecord[] = [];
  let lastOddQuoteRun = -1;
  for (const run of text.matchAll(/"+/g)) {
    if (run[0].length % 2 === 1) lastOddQuoteRun = run.index;
  }
  let mode: "start" | "plain" | "quoted" | "closed" = "start";
  let field = "";
  let fields: string[] = [];
  let malformed = false;
  let line = 1;
  let firstLine = 1;
  function finishRecord() {
    records.push({ line: firstLine, fields: [...fields, field], malformed: malformed || mode === "quoted" });
    assertRowLimit(records.length - 1);
    field = "";
    fields = [];
    malformed = false;
    mode = "start";
  }

  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === "\r" || char === "\n") {
      let newline = char;
      if (char === "\r" && text[i + 1] === "\n") {
        newline = "\r\n";
        i++;
      }
      line++;
      if (mode === "quoted") field += newline;
      else {
        finishRecord();
        firstLine = line;
      }
    } else if (char === '"') {
      if (mode === "start") {
        // After the opening quote, this run and every later run would
        // contain only escaped pairs. Keep the next physical line readable.
        if (i === lastOddQuoteRun) {
          malformed = true;
          mode = "plain";
        } else mode = "quoted";
      }
      else if (mode === "quoted") {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else mode = "closed";
      } else malformed = true;
    } else if (char === "," && mode !== "quoted") {
      fields.push(field);
      field = "";
      mode = "start";
    } else {
      if (mode === "closed") malformed = true;
      else if (mode === "start") mode = "plain";
      field += char;
    }
  }
  if (field || fields.length || mode !== "start" || malformed) finishRecord();
  const header = records.shift();
  if (!header || header.malformed || header.fields.length !== 2 || header.fields.join(",") !== csvHeader) {
    throw new ImportError(`CSV 表头应为 ${csvHeader}，请使用导入模板。`);
  }
  return records;
}

export async function readImportFile(file: File) {
  const format = file.name.split(".").at(-1)?.toLowerCase();
  if (!file.name.includes(".") || (format !== "csv" && format !== "txt")) {
    throw new ImportError("请选择 CSV 或 TXT 文件。");
  }
  if (file.size > maxBytes) throw new ImportError("文件不能超过 1 MiB，请拆分后再试。", 413);
  const bytes = Buffer.from(await file.arrayBuffer());
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new ImportError("文件必须使用 UTF-8 编码。");
  }
  if (format === "csv") return { format, bytes, records: csvRecords(text) };
  const lines = text.split(/\r\n|\r|\n/);
  if (lines.at(-1) === "") lines.pop();
  assertRowLimit(lines.length);
  const records: ImportRecord[] = lines.map((line, index) => ({ line: index + 1, fields: line.split("\t") }));
  return { format, bytes, records };
}
