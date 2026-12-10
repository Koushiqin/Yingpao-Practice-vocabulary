import { posix } from "node:path";
import { crc32 } from "node:zlib";
import { SaxesParser, type SaxesTagPlain } from "saxes";
import { fromBufferPromise, type Entry } from "yauzl";
import { ImportError } from "./import-error";
import type { xlsxPreviewLimits } from "./xlsx-preview-limits";
import type { XlsxTiming } from "./xlsx-timing";

type Limits = ReturnType<typeof xlsxPreviewLimits>;
type CellVisitor = (line: number, column: number, value: string) => void;
type XmlVisitor = {
  open?: (tag: SaxesTagPlain, path: string) => void;
  close?: (name: string, path: string) => void;
  text?: (text: string, path: string) => void;
};

function parseXml(xml: string, scan: () => void, visitor: XmlVisitor) {
  const parser = new SaxesParser();
  const stack: string[] = [];
  let path = "";
  const visitText = (text: string) => visitor.text?.(text, path);
  parser.on("doctype", () => { throw new Error("Unexpected DOCTYPE"); });
  parser.on("text", visitText);
  parser.on("cdata", visitText);
  parser.on("opentag", (tag) => {
    scan();
    if (stack.length >= 64) throw new ImportError("工作簿超出解析扫描范围限制。", 413);
    stack.push(tag.name.split(":").at(-1)!);
    path = stack.join("/");
    visitor.open?.(tag, path);
  });
  parser.on("closetag", () => {
    const name = stack.pop()!;
    visitor.close?.(name, path);
    path = stack.join("/");
  });
  parser.write(xml).close();
}

function readSharedStrings(xml: string, scan: () => void) {
  const strings: string[] = [];
  let text = "";
  parseXml(xml, scan, {
    open: (_, path) => { if (path === "sst/si") text = ""; },
    text: (value, path) => { if (path === "sst/si/t" || path === "sst/si/r/t") text += value; },
    close: (_, path) => { if (path === "sst/si") strings.push(text); },
  });
  return strings;
}

const rowPath = "worksheet/sheetData/row";
const cellPath = rowPath + "/c";

function columnNumber(letters: string) {
  let column = 0;
  for (const letter of letters) column = column * 26 + letter.charCodeAt(0) - 64;
  return column;
}

function visitCells(xml: string, scan: () => void, strings: string[], visit: CellVisitor) {
  let sawSheetData = false;
  let line = 0;
  let previousLine = 0;
  let column = 0;
  let type = "";
  let value = "";
  const columns = new Set<number>();
  parseXml(xml, scan, {
    open: ({ attributes }, path) => {
      if (path === "worksheet/sheetData") {
        if (sawSheetData) throw new Error("Duplicate sheet data");
        sawSheetData = true;
      }
      if (path === rowPath) {
        line = Number(attributes.r ?? previousLine + 1);
        if (!Number.isInteger(line) || line <= previousLine || line > 1_048_576) throw new Error("Invalid row");
        previousLine = line;
        column = 0;
        columns.clear();
      }
      if (path === cellPath) {
        if (attributes.r === undefined) {
          column++;
        } else {
          const address = /^([A-Z]{1,3})([1-9][0-9]*)$/.exec(attributes.r);
          if (!address || Number(address[2]) !== line) throw new Error("Invalid cell");
          column = columnNumber(address[1]);
        }
        if (column > 16_384 || columns.has(column)) throw new Error("Invalid cell");
        columns.add(column);
        value = "";
        type = attributes.t ?? "";
      }
    },
    text: (text, path) => {
      if (path === cellPath + "/v" || path === cellPath + "/is/t" || path === cellPath + "/is/r/t") value += text;
    },
    close: (_, path) => {
      if (path !== cellPath || value === "") return;
      if (type === "s") {
        const index = Number(value);
        if (!/^\d+$/.test(value) || strings[index] === undefined) throw new Error("Invalid shared string");
        value = strings[index];
      } else if (type === "b") {
        value = value === "1" ? "TRUE" : "FALSE";
      }
      visit(line, column, value.replace(/_x([\da-f]{4})_/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))));
    },
  });
  if (!sawSheetData) throw new Error("Missing sheet data");
}

function partPath(source: string, target: string) {
  return posix.normalize(target.startsWith("/") ? target.slice(1) : posix.join(posix.dirname(source), target));
}

function relationships(xml: string, scan: () => void) {
  const entries = new Map<string, { type: string; target: string }>();
  parseXml(xml, scan, {
    open: ({ attributes }, path) => {
      if (path !== "Relationships/Relationship" || attributes.TargetMode === "External") return;
      if (!attributes.Id || !attributes.Type || !attributes.Target || entries.has(attributes.Id)) {
        throw new Error("Invalid relationship");
      }
      entries.set(attributes.Id, { type: attributes.Type.split("/").at(-1)!, target: attributes.Target });
    },
  });
  return entries;
}

export async function visitXlsxWorkbook(
  bytes: Buffer,
  limits: Limits,
  sheet: (name: string) => { cell: CellVisitor; end: () => void },
  timing?: XlsxTiming,
) {
  const start = performance.now();
  let inflate = 0;
  let sheetName = "";
  try {
    const zip = await fromBufferPromise(bytes, { lazyEntries: true, autoClose: false });
    try {
      let nodes = 0;
      let scannedTextBytes = 0;
      let expandedBytes = 0;
      let inflatedBytes = 0;
      function scan() {
        if (++nodes > limits.scanNodes) throw new ImportError("工作簿超出解析扫描范围限制。", 413);
      }

      const entries = new Map<string, Entry>();
      for await (const entry of zip.eachEntry()) {
        scan();
        expandedBytes += entry.uncompressedSize;
        if (expandedBytes > limits.expandedBytes) throw new ImportError("工作簿超出解压大小限制。", 413);
        if (entries.has(entry.fileName)) throw new Error("Duplicate ZIP entry");
        entries.set(entry.fileName, entry);
      }

      async function xml(path: string) {
        const start = performance.now();
        const entry = entries.get(path);
        if (!entry) throw new Error("Missing workbook part");
        const stream = await zip.openReadStreamPromise(entry);
        const chunks: Buffer[] = [];
        for await (const chunk of stream) {
          inflatedBytes += chunk.length;
          if (inflatedBytes > limits.expandedBytes) throw new ImportError("工作簿超出解压大小限制。", 413);
          chunks.push(chunk);
        }
        const content = Buffer.concat(chunks);
        if (crc32(content) !== entry.crc32) throw new Error("Invalid ZIP checksum");
        const decoded = new TextDecoder("utf-8", { fatal: true }).decode(content);
        inflate += performance.now() - start;
        return decoded;
      }

      const root = relationships(await xml("_rels/.rels"), scan);
      const workbook = [...root.values()].find(({ type }) => type === "officeDocument");
      if (!workbook) throw new Error("Missing workbook");
      const workbookPath = partPath("", workbook.target);
      const workbookRels = posix.join(posix.dirname(workbookPath), "_rels", posix.basename(workbookPath) + ".rels");
      const rels = relationships(await xml(workbookRels), scan);
      const shared = [...rels.values()].find(({ type }) => type === "sharedStrings");
      const strings = shared ? readSharedStrings(await xml(partPath(workbookPath, shared.target)), scan) : [];
      const sheets = new Map<string, string>();
      parseXml(await xml(workbookPath), scan, {
        open: ({ attributes }, path) => {
          if (path !== "workbook/sheets/sheet") return;
          const id = Object.entries(attributes).find(([name]) => name.endsWith(":id"))?.[1];
          const relationship = id && rels.get(id);
          if (!attributes.name || !relationship || sheets.has(attributes.name)) throw new Error("Invalid sheet");
          if (relationship.type === "worksheet") sheets.set(attributes.name, relationship.target);
        },
      });
      if (!sheets.size) throw new Error("Missing worksheets");
      const worksheetParts = new Set<string>();
      for (const [name, target] of sheets) {
        sheetName = name;
        const path = partPath(workbookPath, target);
        if (worksheetParts.has(path)) throw new ImportError(`工作表「${name}」重复引用了同一个工作表文件。`);
        worksheetParts.add(path);
        const visitor = sheet(name);
        visitCells(await xml(path), scan, strings, (line, column, value) => {
          scannedTextBytes += Buffer.byteLength(value);
          if (scannedTextBytes > limits.expandedBytes) {
            throw new ImportError("工作簿超出解析文本大小限制。", 413);
          }
          visitor.cell(line, column, value);
        });
        visitor.end();
      }
    } finally {
      zip.close();
    }
  } catch (error) {
    if (error instanceof ImportError) {
      if (sheetName && error.status === 413) throw new ImportError(`工作表「${sheetName}」：${error.message}`, 413);
      throw error;
    }
    throw new ImportError(sheetName ? `工作表「${sheetName}」损坏或格式无效。` : "Excel 文件损坏或格式无效。");
  }
  timing?.("inflate", inflate);
  timing?.("scan", performance.now() - start - inflate);
}
