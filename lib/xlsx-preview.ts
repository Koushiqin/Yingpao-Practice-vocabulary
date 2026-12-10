import { randomUUID } from "node:crypto";
import { db } from "./db";
import { matchPreviewRows } from "./xlsx-match";
import { demoUserId } from "./demo-account";
import { ImportError } from "./import-error";
import { pairXlsxExamples } from "./xlsx-examples";
import { maxWordsPerUnit, xlsxHeaders, type XlsxPreview, type XlsxPreviewRow } from "./xlsx-preview-contract";
import { readXlsxRequest, xlsxPreviewLimits } from "./xlsx-preview-limits";
import { visitXlsxWorkbook } from "./xlsx-workbook";
import type { XlsxTiming } from "./xlsx-timing";

function previewRow(line: number, values: string[]): XlsxPreviewRow {
  const [word, phoneticUk, phoneticUs, meaningZh, meaningEn, rawExamples, rawTranslations] = values;
  const spelling = word.trim();
  const errors: string[] = [];
  if (!spelling) errors.push("请填写单词。");
  if ([...spelling].length > 50) errors.push("单词不能超过 50 字符。");
  const examples = pairXlsxExamples(rawExamples, rawTranslations);
  if (!examples) errors.push("例句和译文组数不一致，缺译文的位置请单独填一组 -。");
  return {
    id: randomUUID(), line, spelling, phoneticUk, phoneticUs, meaningZh, meaningEn,
    rawExamples, rawTranslations, examples, errors,
  };
}

function workbookSheet(name: string, units: XlsxPreview["units"]) {
  const rows: XlsxPreviewRow[] = [];
  const values = new Map<number, string>();
  let line = 0;
  let words = 0;
  let header = false;

  function finishRow() {
    if (!values.size) return;
    const fields = xlsxHeaders.map((_, index) => values.get(index + 1) ?? "");
    if (line === 1 && values.size === xlsxHeaders.length && xlsxHeaders.every((label, i) => fields[i] === label)) {
      header = true;
    } else {
      if (!header) throw new ImportError(`工作表「${name}」第 1 行的表头不符，请使用七列表头的模板。`);
      const row = previewRow(line, fields);
      if (row.spelling && ++words > maxWordsPerUnit) {
        throw new ImportError(`工作表「${name}」第 ${line} 行超过每个单元 ${maxWordsPerUnit} 个单词的上限。`, 413);
      }
      rows.push(row);
    }
    values.clear();
  }

  return {
    cell(nextLine: number, column: number, value: string) {
      if (line !== nextLine) {
        finishRow();
        line = nextLine;
      }
      if (value.trim()) values.set(column, value);
    },
    end() {
      finishRow();
      if (rows.length) units.push({ id: randomUUID(), name, rows });
    },
  };
}

function titleFromRequest(request: Request) {
  let name: string;
  try {
    name = decodeURIComponent(request.headers.get("x-file-name") ?? "");
  } catch {
    throw new ImportError("Excel 文件名无效。");
  }
  if (!/\.xlsx$/i.test(name) || /[/\\\u0000-\u001f]/.test(name)) throw new ImportError("请选择 .xlsx 文件。");
  return name.slice(0, -5);
}

export async function createXlsxPreview(request: Request, timing?: XlsxTiming): Promise<XlsxPreview> {
  const title = titleFromRequest(request);
  const limits = xlsxPreviewLimits();
  const startRead = performance.now();
  const bytes = await readXlsxRequest(request, limits.requestBytes);
  timing?.("read", performance.now() - startRead);
  const units: XlsxPreview["units"] = [];
  await visitXlsxWorkbook(bytes, limits, (name) => workbookSheet(name, units), timing);
  if (!units.length) throw new ImportError("Excel 没有可预览的数据行。");

  const previewId = randomUUID();
  const startWrite = performance.now();
  await db.xlsxImportPreview.create({ data: { id: previewId, userId: demoUserId, title, units } });
  timing?.("preview_write", performance.now() - startWrite);
  const filled = await matchPreviewRows(units.flatMap(unit => unit.rows));
  let offset = 0;
  return { previewId, title, units: units.map(unit => {
    const rows = filled.slice(offset, offset + unit.rows.length);
    offset += rows.length;
    return { ...unit, rows };
  }) };
}
