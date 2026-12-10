import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { workbook, inline, row, sheet, header } from "../tests/xlsx-fixtures.mjs";

export const capacityLimits = {
  VOCAB_XLSX_REQUEST_BYTES: "2097152",
  VOCAB_XLSX_EXPANDED_BYTES: "16777216",
  VOCAB_XLSX_SCAN_NODES: "200000",
  VOCAB_XLSX_CONFIRM_BYTES: "4194304",
};

export async function verifyCapacity({ origin, basePath, database }) {
  const uploadLimit = Number(capacityLimits.VOCAB_XLSX_REQUEST_BYTES);
  const confirmLimit = Number(capacityLimits.VOCAB_XLSX_CONFIRM_BYTES);
  const expandedLimit = Number(capacityLimits.VOCAB_XLSX_EXPANDED_BYTES);
  const scanLimit = Number(capacityLimits.VOCAB_XLSX_SCAN_NODES);
  const endpoint = origin + basePath + "/api/import/xlsx";
  const db = new DatabaseSync(database, { readOnly: true });
  const countBooks = () => db.prepare('SELECT count(*) AS total FROM "Book"').get().total;

  async function post(sample, body, status, confirm = false) {
    const start = performance.now();
    const response = await fetch(endpoint + (confirm ? "/confirm" : ""), {
      method: "POST", body, signal: AbortSignal.timeout(60_000),
      headers: confirm ? { "content-type": "application/json" } : { "x-file-name": sample + ".xlsx" },
    });
    const result = await response.text();
    assert.equal(response.status, status, sample + ": " + result.slice(0, 500));
    const timings = response.headers.get("server-timing");
    if (status === 200) assert.match(timings ?? "", confirm ? /read;dur=.*(?:db_write|replay);dur=/ : /read;dur=.*inflate;dur=.*scan;dur=.*preview_write;dur=/);
    console.log("08 capacity " + JSON.stringify({
      sample, status, requestBytes: Buffer.byteLength(body), responseBytes: Buffer.byteLength(result),
      elapsedMs: Math.round(performance.now() - start), timings,
    }));
    return JSON.parse(result);
  }

  const basic = sheet(header, row(2, inline("A2", "capacity"), inline("D2", "容量")));
  const sheets = [["Capacity", basic]];
  const uploadAtLimit = workbook(sheets, uploadLimit - workbook(sheets, 1).length + 1);
  const uploadOverLimit = workbook(sheets, uploadLimit - workbook(sheets, 1).length + 2);
  const compressible = bytes => workbook([["Compressed", basic.replace("</worksheet>", "<!--" + "x".repeat(bytes) + "--></worksheet>")]]);
  const formatted = count => workbook([["Formatting", sheet(header,
    row(2, inline("A2", "format"), inline("D2", "格式")),
    ...Array.from({ length: count }, (_, i) => row(i + 3, '<c s="1"/>')),
  )]]);
  const multiUnit = workbook(Array.from({ length: 4 }, (_, unit) => ["Capacity" + unit, sheet(header,
    ...Array.from({ length: 300 }, (_, index) => {
      const line = index + 2;
      return row(line, inline("A" + line, "capacity-" + unit + "-" + index),
        inline("D" + line, "容量"), inline("E" + line, "long ".repeat(600).trim()));
    }),
  )]));

  try {
    console.log("08 limits " + JSON.stringify(capacityLimits));
    await post("warmup", workbook(sheets), 200);
    assert.equal(uploadAtLimit.length, uploadLimit);
    assert.equal(uploadOverLimit.length, uploadLimit + 1);
    await post("upload-at-limit", uploadAtLimit, 200);
    assert.match((await post("upload-plus-one", uploadOverLimit, 413)).error, /2,097,152/);
    await post("high-compression-allowed", compressible(expandedLimit - 64 * 1024), 200);
    assert.match((await post("high-compression-rejected", compressible(expandedLimit), 413)).error, /解压/);
    const formatPreview = await post("format-range-allowed", formatted(scanLimit / 2 - 100), 200);
    assert.equal(formatPreview.units[0].rows.length, 1);
    assert.match((await post("format-range-rejected", formatted(scanLimit / 2), 413)).error, /扫描/);
    const preview = await post("four-units-long-text", multiUnit, 200);
    assert.deepEqual(preview.units.map(unit => unit.rows.length), [300, 300, 300, 300]);
    const draft = {
      previewId: preview.previewId, title: "08 capacity",
      units: preview.units.map(unit => ({ id: unit.id, rows: unit.rows.map(item => ({
        id: item.id, spelling: item.spelling, phoneticUk: item.phoneticUk, phoneticUs: item.phoneticUs,
        meaningZh: item.meaningZh, meaningEn: item.meaningEn, examples: item.examples,
      })) })),
    };
    const first = draft.units[0].rows[0];
    first.meaningEn += "x".repeat(confirmLimit - Buffer.byteLength(JSON.stringify(draft)));
    const atLimit = JSON.stringify(draft);
    assert.equal(Buffer.byteLength(atLimit), confirmLimit);
    first.meaningEn += "x";
    const overLimit = JSON.stringify(draft);
    assert.equal(Buffer.byteLength(overLimit), confirmLimit + 1);
    const before = countBooks();
    assert.match((await post("confirm-plus-one", overLimit, 413, true)).error, /4,194,304/);
    assert.equal(countBooks(), before);
    assert.equal(db.prepare('SELECT confirmedBookId FROM "XlsxImportPreview" WHERE id = ?')
      .get(preview.previewId).confirmedBookId, null);
    const confirmations = await Promise.all([1, 2].map(index => post("confirm-at-limit-" + index, atLimit, 200, true)));
    assert.equal(confirmations[0].bookId, confirmations[1].bookId);
    assert.equal(countBooks(), before + 1);
    const bookId = confirmations[0].bookId;
    for (const [table, count] of [["BookUnit", 4], ["BookWord", 1200], ["UnitWord", 1200]]) {
      assert.equal(db.prepare('SELECT count(*) AS total FROM "' + table + '" WHERE bookId = ?').get(bookId).total, count);
    }
    console.log("08 capacity SQLite: 1 book, 4 units, 1200 book memberships and 1200 unit memberships.");
  } finally {
    db.close();
  }
}
