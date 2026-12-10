import { ImportError } from "./import-error";

function limit(name: string, fallback: number) {
  const configured = process.env[name];
  if (configured === undefined) return fallback;
  const value = Number(configured);
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error(`Invalid ${name}`);
  return value;
}

export function xlsxPreviewLimits() {
  return {
    requestBytes: limit("VOCAB_XLSX_REQUEST_BYTES", 2 * 1024 * 1024),
    expandedBytes: limit("VOCAB_XLSX_EXPANDED_BYTES", 16 * 1024 * 1024),
    scanNodes: limit("VOCAB_XLSX_SCAN_NODES", 200_000),
  };
}

export function requestLimitMessage(bytes: number) {
  return `Excel 文件大小不能超过 ${bytes.toLocaleString("zh-CN")} 字节。`;
}

export async function readXlsxRequest(request: Request, limit: number) {
  return readLimitedBody(request, limit, requestLimitMessage(limit), "请选择 .xlsx 文件。");
}

export function xlsxConfirmLimit() {
  return limit("VOCAB_XLSX_CONFIRM_BYTES", 4 * 1024 * 1024);
}

export function readConfirmRequest(request: Request) {
  const bytes = xlsxConfirmLimit();
  return readLimitedBody(request, bytes, `确认草稿不能超过 ${bytes.toLocaleString("zh-CN")} 字节。`, "请提交确认草稿。");
}

async function readLimitedBody(request: Request, limit: number, tooLarge: string, missing: string) {
  if (Number(request.headers.get("content-length")) > limit) {
    throw new ImportError(tooLarge, 413);
  }
  const reader = request.body?.getReader();
  if (!reader) throw new ImportError(missing);
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks, bytes);
      bytes += value.byteLength;
      if (bytes > limit) {
        void reader.cancel().catch(() => undefined);
        throw new ImportError(tooLarge, 413);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
}
