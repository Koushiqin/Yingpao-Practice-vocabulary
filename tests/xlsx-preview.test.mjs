import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { workbook, inline, row, sheet, header, exampleLineEndings } from "./xlsx-fixtures.mjs";

const template = await readFile(new URL("../public/templates/wordbook.xlsx", import.meta.url));
const directory = await mkdtemp(join(tmpdir(), "vocab-xlsx-"));
process.env.DATABASE_URL = "file:" + join(directory, "test.db").replaceAll("\\", "/");
test.before(() => {
  execFileSync(process.execPath, ["scripts/migrate.mjs"]);
  execFileSync(process.execPath, ["--import", "tsx", "prisma/seed.ts"]);
});
test.after(async () => {
  const { db } = await import("../lib/db.ts");
  await db.$disconnect();
  await rm(directory, { recursive: true, force: true });
});

async function preview(bytes, name = "words.xlsx") {
  const { POST } = await import("../app/api/import/xlsx/route.ts");
  return POST(new Request("http://localhost/api/import/xlsx", {
    method: "POST",
    headers: { "x-file-name": encodeURIComponent(name) },
    body: bytes,
  }));
}

test("原版模板预览保留工作表顺序和独立的原始行标识", async () => {
  const { GET } = await import("../app/api/books/route.ts");
  const books = async () => (await GET(new Request("http://localhost/api/books"))).json();
  const before = await books();
  const response = await preview(template, "练习.xlsx");
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.title, "练习");
  assert.ok(data.previewId);
  assert.deepEqual(data.units.map(({ name, rows }) => [name, rows.map(({ line, spelling }) => [line, spelling])]), [
    ["Unit1", [[2, "hello"]]],
    ["Unit2", [[2, "hello"]]],
    ["Unit3", [[2, "hello"]]],
  ]);
  assert.equal(new Set(data.units.map(({ id }) => id)).size, 3);
  assert.equal(new Set(data.units.map(({ rows }) => rows[0].id)).size, 3);
  assert.equal(data.units[0].rows[0].meaningZh, "int./n.你好");
  assert.equal(data.units[0].rows[0].phoneticUk, "/həˈləʊ/");
  assert.deepEqual(data.units[0].rows[0].examples, [{
    sentence: "Hello John, how are you?",
    translation: "哈罗，约翰，你好吗？",
  }]);
  assert.deepEqual(await books(), before);
});

test("保留原始行与配对错误，跳过空工作表和仅格式的行", async () => {
  const response = await preview(workbook([
    ["格式", sheet(row(800, '<c r="A800" s="1"/>'))],
    ["Chapter 2", sheet(header,
      row(2, inline("A2", "  first  "), inline("F2", "One\ncontinues\n \nTwo")),
      row(9, '<c r="A9" s="1"/>'),
      row(10, inline("D10", "缺拼写")),
      row(12, inline("A12", "x".repeat(51)), inline("F12", "One\ncontinues\n\nTwo"), inline("G12", "-\n\n-")),
      row(15, inline("A15", "last"), inline("F15", "One\n\nTwo"), inline("G15", "只有一组")))],
    ["只有表头", sheet(header)],
  ]));
  const data = await response.json();
  assert.equal(response.status, 200, data.error);
  assert.deepEqual(data.units.map((unit) => unit.name), ["Chapter 2"]);
  const [first, missing, long, last] = data.units[0].rows;
  assert.deepEqual(data.units[0].rows.map((item) => item.line), [2, 10, 12, 15]);
  assert.equal(first.spelling, "first");
  assert.match(missing.errors[0], /填写单词/);
  assert.match(long.errors[0], /50 字符/);
  assert.deepEqual(first.examples, [{ sentence: "One\ncontinues", translation: "" }, { sentence: "Two", translation: "" }]);
  assert.deepEqual(long.examples, first.examples);
  assert.equal(last.rawExamples, "One\n\nTwo");
  assert.equal(last.rawTranslations, "只有一组");
  assert.equal(last.examples, null);
  assert.match(last.errors[0], /组数不一致/);
});

test("例句分组跨换行格式一致，空译文和占位等价，组数不匹配时拒绝配对", async () => {
  const { pairXlsxExamples } = await import("../lib/xlsx-examples.ts");
  const untranslated = [{ sentence: "First.", translation: "" }, { sentence: "Second.", translation: "" }];
  for (const { name, text } of exampleLineEndings) {
    const sentences = ["First.", " ", "Second."].join(text);
    const split = text.repeat(2);
    assert.deepEqual(pairXlsxExamples(sentences, ["第一句", "-"].join(split)),
      [{ sentence: "First.", translation: "第一句" }, { sentence: "Second.", translation: "" }], name);
    assert.deepEqual(pairXlsxExamples(sentences, ""), untranslated, name);
    assert.deepEqual(pairXlsxExamples(sentences, ["-", "-"].join(split)), untranslated, name);
    assert.equal(pairXlsxExamples(sentences, "第一句"), null, name);
    assert.equal(pairXlsxExamples("", "第一句"), null, name);
  }
});

test("Excel 上传保留三种原始换行，配对错误带原文和 Excel 行号", async () => {
  const response = await preview(workbook(exampleLineEndings.map(({ name, xml }) => {
    const split = xml.repeat(2);
    const sentences = "First." + split + "Second.";
    return [name, sheet(header,
      row(2, inline("A2", "valid"), inline("F2", sentences), inline("G2", "第一句" + split + "-")),
      row(5, inline("A5", "invalid"), inline("F5", sentences), inline("G5", "只有一组")),
    )];
  })));
  assert.equal(response.status, 200);
  const { units } = await response.json();
  for (const { name, text } of exampleLineEndings) {
    const [valid, invalid] = units.find(unit => unit.name === name).rows;
    const split = text.repeat(2);
    assert.equal(valid.rawExamples, "First." + split + "Second.", name);
    assert.equal(valid.rawTranslations, "第一句" + split + "-", name);
    assert.deepEqual(valid.examples,
      [{ sentence: "First.", translation: "第一句" }, { sentence: "Second.", translation: "" }], name);
    assert.equal(invalid.line, 5, name);
    assert.equal(invalid.rawExamples, valid.rawExamples, name);
    assert.equal(invalid.rawTranslations, "只有一组", name);
    assert.equal(invalid.examples, null, name);
    assert.match(invalid.errors[0], /组数不一致/, name);
  }
});

test("300 个拼写加一条缺拼写行通过，301 个拼写定位到工作表和原始行", async () => {
  const words = Array.from({ length: 300 }, (_, i) => row(i + 2, inline("A" + (i + 2), "word" + i)));
  const allowed = await preview(workbook([["Chapter", sheet(header, ...words, row(302, inline("D302", "释义")))]]));
  assert.equal(allowed.status, 200);
  assert.equal((await allowed.json()).units[0].rows.length, 301);
  const rejected = await preview(workbook([["Chapter", sheet(header, ...words, row(303, inline("A303", "overflow")))]]));
  assert.equal(rejected.status, 413);
  assert.match((await rejected.json()).error, /Chapter.*303.*300/);
});

test("拒绝非 XLSX、损坏文件、错误表头与没有数据行的工作簿", async () => {
  for (const [bytes, name, message] of [
    [template, "words.csv", /\.xlsx/],
    [Buffer.from("invalid"), "words.xlsx", /损坏/],
    [workbook([["标题错误", sheet(row(1, inline("A1", "错误")))] ]), "words.xlsx", /标题错误.*表头/],
    [workbook([["缺少工作表内容", "<worksheet/>"], ["正常", sheet(header, row(2, inline("A2", "word")))] ]), "words.xlsx", /缺少工作表内容.*损坏/],
    [workbook([["空", sheet(header)]]), "words.xlsx", /没有可预览的数据/],
  ]) {
    const response = await preview(bytes, name);
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, message);
  }
});

test("同一工作表成员不能通过不同的关系重复解析", async () => {
  const data = sheet(header, row(2, inline("A2", "duplicate")));
  const response = await preview(workbook([["Original", data], ["Alias", data, "./sheet0.xml"]]));
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /Alias.*重复引用/);
});

test("工作表可混用显式单元格地址和省略的连续地址", async () => {
  const data = sheet(header, row(2,
    '<c t="inlineStr"><is><t>word</t></is></c>',
    inline("D2", "中文"),
    '<c t="inlineStr"><is><t>English</t></is></c>'));
  const response = await preview(workbook([["Implicit", data]]));
  assert.equal(response.status, 200);
  const { spelling, meaningZh, meaningEn } = (await response.json()).units[0].rows[0];
  assert.deepEqual([spelling, meaningZh, meaningEn], ["word", "中文", "English"]);
});

test("在流式请求、解压量和格式区域扫描超限时拒绝预览", async () => {
  for (const [name, value, bytes, reason] of [
    ["VOCAB_XLSX_REQUEST_BYTES", "100", template, /100 字节/],
    ["VOCAB_XLSX_EXPANDED_BYTES", "1500", workbook([["Large", sheet(header, row(2, inline("A2", "a".repeat(5000))))]]), /解压大小/],
    ["VOCAB_XLSX_SCAN_NODES", "55", workbook([["Formatted", sheet(header, ...Array.from({ length: 40 }, (_, i) =>
      row(i + 2, `<c r="A${i + 2}" s="1"/>`)))]]), /Formatted.*扫描范围/],
  ]) {
    process.env[name] = value;
    try {
      const response = await preview(bytes);
      assert.equal(response.status, 413);
      assert.match((await response.json()).error, reason);
    } finally {
      delete process.env[name];
    }
  }
});

test("预览只从精确匹配的单一系统来源补齐空字段", async () => {
  const { db } = await import("../lib/db.ts");
  for (const [id, fields] of [
    ["a", { meaningEn: "dictionary English" }],
    ["b", { phoneticUk: "uk", phoneticUs: "us" }],
    ["c", { phoneticUk: "other uk", phoneticUs: "other us" }],
  ]) {
    await db.word.create({ data: { id: "source-" + id, spelling: " Variant ", meaning: "legacy", ...fields, memberships: { create: { bookId: "sat" } } } });
  }
  const response = await preview(workbook([["A", sheet(header,
    row(2, inline("A2", " PREDICT "), inline("E2", "my English")),
    row(3, inline("A3", "variant"), inline("D3", "自填")),
    row(4, inline("A4", "predic")))]]));
  const { units } = await response.json();
  const [known, variant, partial] = units[0].rows;
  assert.equal(known.meaningZh, "预测");
  assert.equal(known.meaningEn, "my English");
  assert.deepEqual([variant.phoneticUk, variant.phoneticUs, variant.meaningZh, variant.meaningEn], ["uk", "us", "自填", ""]);
  assert.equal(partial.meaningZh, "");
});

test("重新匹配可返回单一来源及空的无命中结果", async () => {
  const { GET } = await import("../app/api/import/xlsx/match/route.ts");
  for (const [word, expected] of [[" PREDICT ", "预测"], ["predic", ""]]) {
    const response = await GET(new Request("http://localhost/?spelling=" + encodeURIComponent(word)));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { phoneticUk: "", phoneticUs: "", meaningZh: expected, meaningEn: "" });
  }
});

async function confirmDraft(draft) {
  const { POST } = await import("../app/api/import/xlsx/confirm/route.ts");
  return POST(new Request("http://localhost/api/import/xlsx/confirm", { method: "POST", body: JSON.stringify(draft) }));
}

test("预览草稿即时诊断：补齐后的释义和同单元重复分别校验", async () => {
  const { validateXlsxDraft } = await import("../lib/xlsx-draft-validation.ts");
  const draft = await (await preview(workbook([
    ["甲", sheet(header,
      row(2, inline("A2", "predict")),
      row(4, inline("A4", "unmatched-preview-word")),
      row(7, inline("A7", "same"), inline("D7", "同义"), inline("F7", "An example.")),
      row(8, inline("A8", "SAME"), inline("D8", " 同义 "), inline("F8", "An example."), inline("G8", "-")),
      row(9, inline("A9", "same"), inline("D9", "另一义")))],
    ["乙", sheet(header, row(3, inline("A3", "same"), inline("D3", "同义"), inline("F3", "An example.")))],
  ]))).json();
  const [suggested, missing, , duplicate] = draft.units[0].rows;
  assert.equal(suggested.meaningZh, "预测");
  const diagnosis = validateXlsxDraft(draft.units);
  assert.deepEqual([...diagnosis.rowErrors.keys()], [missing.id, duplicate.id]);
  assert.match(diagnosis.rowErrors.get(missing.id)[0], /请填写中文解释或英文解释/);
  assert.match(diagnosis.rowErrors.get(duplicate.id)[0], /同单元.*重复/);
  assert.equal(diagnosis.unitErrors.size, 0);

  missing.meaningEn = "manually supplied";
  draft.units[0].rows = draft.units[0].rows.filter(row => row.id !== duplicate.id);
  assert.equal(validateXlsxDraft(draft.units).rowErrors.size, 0);
  const confirmed = await confirmDraft(draft);
  assert.equal(confirmed.status, 200);
  const { bookId } = await confirmed.json();
  const { GET } = await import("../app/api/books/route.ts");
  const detail = await (await GET(new Request("http://localhost/?view=units&id=" + bookId))).json();
  const reused = detail.units[1].members[0].word.id;
  assert.equal(detail.units[0].members.find(m => m.word.meaningZh === "同义").word.id, reused);
});

test("模板确认并发重试只建一本，保留三个单元和唯一整书归属", async () => {
  const draft = await (await preview(template)).json();
  const { db } = await import("../lib/db.ts");
  const before = await db.book.count();
  const results = await Promise.all([confirmDraft(draft), confirmDraft(draft)]);
  const [a, b] = await Promise.all(results.map(async r => {
    assert.equal(r.status, 200);
    return r.json();
  }));
  assert.deepEqual(a, b);
  const reordered = JSON.stringify(draft, (_key, value) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).reverse())
      : value);
  assert.notEqual(reordered, JSON.stringify(draft));
  const replay = await confirmDraft(JSON.parse(reordered));
  assert.equal(replay.status, 200);
  assert.deepEqual(await replay.json(), { bookId: a.bookId });

  const legacyFingerprint = createHash("sha256").update(JSON.stringify(draft, [
    "title", "units", "rows", "id", "spelling", "phoneticUk", "phoneticUs", "meaningZh", "meaningEn",
    "examples", "sentence", "translation",
  ])).digest("hex");
  const saved = await db.xlsxImportPreview.findFirstOrThrow({ where: { id: draft.previewId } });
  assert.equal(saved.confirmedHash, legacyFingerprint);
  assert.equal(saved.confirmedBookId, a.bookId);

  assert.equal((await confirmDraft({ ...draft, title: "changed" })).status, 409, "title");
  for (const field of ["spelling", "phoneticUk", "phoneticUs", "meaningZh", "meaningEn"]) {
    const edited = structuredClone(draft);
    edited.units[0].rows[0][field] += " changed";
    assert.equal((await confirmDraft(edited)).status, 409, field);
  }
  for (const field of ["sentence", "translation"]) {
    const edited = structuredClone(draft);
    edited.units[0].rows[0].examples[0][field] += " changed";
    assert.equal((await confirmDraft(edited)).status, 409, field);
  }
  assert.equal(await db.book.count(), before + 1);

  const { GET } = await import("../app/api/books/route.ts");
  const legacyPage = await (await GET(new Request("http://localhost/?id=" + a.bookId))).json();
  assert.equal(legacyPage.units, undefined, "普通分页应只返回当页词条");
  const detail = await (await GET(new Request("http://localhost/?view=units&id=" + a.bookId))).json();
  assert.equal(detail.members.length, 1);
  assert.deepEqual(detail.units.map(u => u.name), ["Unit1", "Unit2", "Unit3"]);
  assert.ok(detail.units.every(u => u.members[0].word.id === detail.members[0].word.id));
});

test("确认独立按字节限流，预检不读取，流式越界立即取消且可改小重试", async t => {
  const draft = await (await preview(template)).json();
  const { db } = await import("../lib/db.ts");
  const counts = () => Promise.all([db.book.count(), db.word.count(), db.bookWord.count(), db.bookUnit.count(), db.unitWord.count()]);
  const before = await counts();
  const small = Buffer.from(JSON.stringify(draft));
  const cap = small.length;
  process.env.VOCAB_XLSX_CONFIRM_BYTES = String(cap);
  t.after(() => { delete process.env.VOCAB_XLSX_CONFIRM_BYTES; });
  const large = structuredClone(draft);
  large.units[0].rows[0].meaningZh = "长".repeat(cap);
  const bytes = Buffer.from(JSON.stringify(large));
  const { POST } = await import("../app/api/import/xlsx/confirm/route.ts");
  for (const length of [String(bytes.length), undefined, "1"]) {
    let reads = 0;
    let cancelled = false;
    const stream = new ReadableStream({
      pull(controller) {
        reads++;
        if (reads === 1) controller.enqueue(bytes);
        else controller.close();
      },
      cancel() { cancelled = true; },
    }, { highWaterMark: 0 });
    const result = await POST(new Request("http://localhost/", { method: "POST", duplex: "half", body: stream,
      headers: length ? { "content-length": length } : {} }));
    assert.equal(result.status, 413);
    assert.equal(reads, length === String(bytes.length) ? 0 : 1);
    if (reads) assert.equal(cancelled, true);
  }
  assert.deepEqual(await counts(), before);
  assert.equal((await confirmDraft(draft)).status, 200);
});

test("确认标识归属于服务端当前用户，客户端不能指定其他预览所有者", async () => {
  const { db } = await import("../lib/db.ts");
  const draft = await (await preview(template)).json();
  await db.user.create({ data: { id: "other-preview-owner", displayName: "Other" } });
  await db.xlsxImportPreview.updateMany({ where: { id: draft.previewId }, data: { userId: "other-preview-owner" } });
  assert.equal((await confirmDraft({ ...draft, userId: "other-preview-owner" })).status, 404);
});

test("确认核对原单元和行、最终字段与重复项，失败后可修正", async () => {
  const draft = await (await preview(workbook([
    ["甲", sheet(header, row(2, inline("A2", "same"), inline("D2", "甲")), row(8, inline("A8", "same"), inline("E8", "two")))],
    ["乙", sheet(header, row(2, inline("A2", "omit")))],
  ]))).json();
  const invalid = [
    d => { d.previewId = "unknown"; },
    d => { d.units[0].id = d.units[1].id; },
    d => { d.units[0].rows[0].id = d.units[1].rows[0].id; },
    d => { d.units[0].rows[1].id = d.units[0].rows[0].id; },
    d => { d.units[0].rows[1] = { ...d.units[0].rows[0], id: d.units[0].rows[1].id }; },
    d => { d.units[0].rows[0].spelling = "a".repeat(51); },
    d => { d.units[0].rows[0].meaningZh = ""; },
    d => { d.units[0].rows[0].examples = null; },
    d => { d.title = " "; }, d => { d.units = []; },
  ];
  for (const [i, change] of invalid.entries()) {
    const copy = structuredClone(draft);
    copy.units[1].rows[0].meaningZh = "保留";
    change(copy);
    assert.ok([400, 404].includes((await confirmDraft(copy)).status), "case " + i);
  }
  draft.units[1].rows = [];
  draft.units[0].rows.reverse();
  draft.units[0].rows[0].line = 1;
  const [one, two] = await Promise.all([confirmDraft(draft), confirmDraft({ ...draft, title: "并发改名" })]);
  assert.deepEqual([one.status, two.status].sort(), [200, 409]);
  const { bookId } = await (one.ok ? one : two).json();
  const { GET } = await import("../app/api/books/route.ts");
  const detail = await (await GET(new Request("http://localhost/?view=units&id=" + bookId))).json();
  assert.deepEqual(detail.units.map(u => u.name), ["甲"]);
  assert.deepEqual(detail.units[0].members.map(m => m.word.meaning), ["甲", "two"]);
  assert.equal(detail.members.length, 2);
});

test("补齐第 301 条原始行后拒绝确认", async () => {
  const { validateXlsxDraft } = await import("../lib/xlsx-draft-validation.ts");
  const rows = Array.from({ length: 300 }, (_, i) => row(i + 2, inline("A" + (i + 2), "w" + i), inline("E" + (i + 2), "ok")));
  const draft = await (await preview(workbook([["容量", sheet(header, ...rows, row(302, inline("E302", "last")))]]))).json();
  const unitId = draft.units[0].id;
  assert.equal(validateXlsxDraft(draft.units).unitErrors.has(unitId), false);
  draft.units[0].rows[300].spelling = "last";
  assert.match(validateXlsxDraft(draft.units).unitErrors.get(unitId), /容量.*300/);
  assert.match((await (await confirmDraft(draft)).json()).error, /300/);
  draft.units[0].rows.shift();
  assert.equal(validateXlsxDraft(draft.units).unitErrors.has(unitId), false);
  assert.equal((await confirmDraft(draft)).status, 200);
});
