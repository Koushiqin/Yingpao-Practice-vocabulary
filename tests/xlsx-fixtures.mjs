import { crc32, deflateRawSync } from "node:zlib";

// Build minimal workbooks with precise XML cell positions and no writer defaults.
function workbook(sheets, padding = 0) {
  const rel = (id, type, target) => `<Relationship Id="${id}" Type="https://schemas.openxmlformats.org/${type}" Target="${target}"/>`;
  const files = {
    "_rels/.rels": `<Relationships>${rel("r0", "officeDocument", "xl/workbook.xml")}</Relationships>`,
    "xl/workbook.xml": `<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${
      sheets.map(([name], i) => `<sheet name="${name}" r:id="r${i}"/>`).join("")
    }</sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships>${
      sheets.map(([, , target], i) => rel("r" + i, "worksheet", target ?? "sheet" + i + ".xml")).join("")
    }</Relationships>`,
    ...(padding ? { "xl/media/padding.bin": Buffer.alloc(padding) } : {}),
    ...Object.fromEntries(sheets.map(([, xml], i) => ["xl/sheet" + i + ".xml", xml])),
  };
  const local = [];
  const central = [];
  let offset = 0;
  for (const [path, xml] of Object.entries(files)) {
    const name = Buffer.from(path);
    const plain = Buffer.from(xml);
    const stored = path === "xl/media/padding.bin";
    const packed = stored ? plain : deflateRawSync(plain);
    const meta = Buffer.alloc(22);
    meta.writeUInt16LE(20, 0);
    meta.writeUInt16LE(stored ? 0 : 8, 4);
    meta.writeUInt32LE(crc32(plain), 10);
    meta.writeUInt32LE(packed.length, 14);
    meta.writeUInt32LE(plain.length, 18);
    const header = Buffer.alloc(30);
    const entry = Buffer.alloc(46);
    header.writeUInt32LE(0x04034b50);
    entry.writeUInt32LE(0x02014b50);
    meta.copy(header, 4);
    meta.copy(entry, 6);
    header.writeUInt16LE(name.length, 26);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(offset, 42);
    local.push(header, name, packed);
    central.push(entry, name);
    offset += header.length + name.length + packed.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, directory, end]);
}

const inline = (ref, value) => `<c r="${ref}" t="inlineStr"><is><t>${value}</t></is></c>`;
const row = (line, ...cells) => `<row r="${line}">${cells.join("")}</row>`;
const sheet = (...rows) => `<worksheet><dimension ref="A1:XFD1048576"/><sheetData>${rows.join("")}</sheetData></worksheet>`;
const header = row(1, ...["单词", "英式音标", "美式音标", "中文解释", "英文解释", "例句", "例句翻译"]
  .map((label, i) => inline("ABCDEFG"[i] + "1", label)));
// Use XML character references so worksheet parsing preserves the CR characters.
const exampleLineEndings = [
  { name: "LF", text: "\n", xml: "\n" },
  { name: "CRLF", text: "\r\n", xml: "&#13;\n" },
  { name: "CR", text: "\r", xml: "&#13;" },
];

export { workbook, inline, row, sheet, header, exampleLineEndings };
