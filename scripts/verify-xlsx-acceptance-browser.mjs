import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { workbook, inline, row, sheet, header, exampleLineEndings } from "../tests/xlsx-fixtures.mjs";
import { withBrowser } from "./verification-browser.mjs";
import { browseAndStartRound, passRound } from "./verify-learning-round-browser.mjs";

const [origin, workspace, database, basePath] = process.argv.slice(2);
assert.match(origin ?? "", /^http:\/\/127\.0\.0\.1:\d+$/);
assert.equal(resolve(database), resolve(workspace, "browser.db"));
assert.ok(["", "/vocabulary"].includes(basePath));

const originalTemplate = await readFile(new URL("../docs/新增词表模板.xlsx", import.meta.url));
const downloads = join(workspace, "downloads");
const download = join(downloads, "新增词表模板.xlsx");
await mkdir(downloads);
const legacyFiles = { "legacy.csv": "word,meaning\r\nlegacyproof,旧释义\r\n", "legacy.txt": "legacyproof\t旧释义\r\n" };
for (const [name, contents] of Object.entries(legacyFiles)) await writeFile(join(workspace, name), contents);
const invalid = join(workspace, "invalid.xlsx");
await writeFile(invalid, "invalid content");

await withBrowser(origin, workspace, async ({
  until, command, respondToDialog, evaluate, navigate, visible, click, fill, api, setScenario,
}) => {
  const request = (path, options) => fetch(origin + basePath + path, { ...options, signal: AbortSignal.timeout(15_000) });
  const bookAction = data => api(basePath + "/api/books", data);
  const book = id => api(basePath + "/api/books?view=units&id=" + encodeURIComponent(id));
  const spelling = expected => until(expected, () => evaluate(expected =>
    document.querySelector(".study-spelling")?.textContent === expected, expected));
  const present = selector => until(selector, () => evaluate(selector => Boolean(document.querySelector(selector)), selector));
  const rowSelector = id => 'tr[data-row-id="' + id + '"]';
  const uploadedRowId = (preview, unitName, line) => {
    const entry = preview.units.find(unit => unit.name === unitName)?.rows.find(row => row.line === line);
    assert.ok(entry?.id, unitName + " 第 " + line + " 行");
    return entry.id;
  };
  const snapshot = id => evaluate(selector => {
    const row = document.querySelector(selector);
    if (!row) return null;
    return Object.fromEntries([...row.querySelectorAll("[data-field]")].map(cell =>
      [cell.dataset.field, cell.textContent]));
  }, rowSelector(id));
  const issues = id => evaluate(selector => {
    const row = document.querySelector(selector);
    if (!row) return null;
    const description = row.getAttribute("aria-describedby");
    if (!description) return "";
    const errorRow = row.nextElementSibling;
    if (errorRow?.dataset.rowErrorFor !== row.dataset.rowId) return null;
    return errorRow.querySelector("#" + CSS.escape(description))?.textContent ?? null;
  }, rowSelector(id));
  const roundBrowser = { click, visible };
  const readRound = () => api(basePath + "/api/learn/rounds", { action: "resume" });
  const answerReview = async (word, zh, en, translation) => {
    await spelling(word);
    const selfAssessment = await evaluate(() => Array.from(document.querySelectorAll("button"))
      .some(button => button.textContent.trim() === "揭晓释义"));
    if (selfAssessment) {
      await click("揭晓释义");
    } else {
      await click(zh);
    }
    for (const text of [zh, en, translation].filter(Boolean)) await visible(text);
    if (selfAssessment) await click("想起来了");
    await visible(selfAssessment ? "自评通过" : "回答正确");
  };

  setScenario("Excel 入口、原版模板下载及上传约束");
  await navigate(basePath + "/books");
  await click("创建词书");
  const href = await until("创建弹窗中的 Excel 入口", () => evaluate(() => Array.from(document.querySelectorAll("dialog[open] a"))
    .find(link => link.innerText.trim() === "上传 Excel 文档")?.getAttribute("href")));
  assert.equal(href, basePath + "/books/import/xlsx");
  await evaluate(href => Array.from(document.querySelectorAll("dialog[open] a"))
    .find(link => link.getAttribute("href") === href).click(), href);
  await until("进入 Excel 导入页", () => evaluate(href => location.pathname === href, href));
  await visible("2,097,152 字节");
  await visible("每个单元最多 300 个单词");
  const upload = "#xlsx-upload";
  assert.equal(await evaluate(selector => document.querySelector(selector)?.accept, upload), ".xlsx");
  assert.equal(await evaluate(() => document.querySelector("a[download]")?.getAttribute("href")),
    basePath + "/templates/wordbook.xlsx");
  await command("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: downloads });
  await evaluate(() => document.querySelector("a[download]").click());
  assert.deepEqual(await until("浏览器下载原版 Excel", () => readFile(download).catch(error => {
    if (error.code !== "ENOENT") throw error;
  })), originalTemplate);

  async function uploadFile(path) {
    await until("上传输入框完成初始化", () => evaluate(selector => {
      const input = document.querySelector(selector);
      const props = input && Object.keys(input).find(name => name.startsWith("__reactProps$"));
      return Boolean(props && typeof input[props]?.onChange === "function");
    }, upload));
    const { root } = await command("DOM.getDocument");
    const { nodeId } = await command("DOM.querySelector", { nodeId: root.nodeId, selector: upload });
    assert.ok(nodeId);
    await command("DOM.setFileInputFiles", { nodeId, files: [path] });
  }

  async function pressKey(key, windowsVirtualKeyCode, modifiers = 0) {
    const event = { key, code: key === " " ? "Space" : key, windowsVirtualKeyCode, modifiers };
    await command("Input.dispatchKeyEvent", { type: "keyDown", ...event, text: key === " " ? " " : undefined });
    await command("Input.dispatchKeyEvent", { type: "keyUp", ...event });
  }

  const leaveSpellingWithTab = () => pressKey("Tab", 9);

  async function clickRowSaveWithMouse() {
    const position = await evaluate(() => {
      const button = document.querySelector("dialog button[type=submit]");
      button.scrollIntoView({ block: "center" });
      const rect = button.getBoundingClientRect();
      return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2, button: "left", clickCount: 1 };
    });
    await command("Input.dispatchMouseEvent", { type: "mousePressed", ...position });
    await command("Input.dispatchMouseEvent", { type: "mouseReleased", ...position });
  }

  for (const name of Object.keys(legacyFiles)) {
    await uploadFile(join(workspace, name));
    await visible("请选择 .xlsx 文件");
  }

  setScenario("上传实际下载的模板并通过详情页和公开 API 验证建书");
  await uploadFile(download);
  await visible("解析预览");
  await visible("4,194,304 字节");
  const title = "08 Excel " + (basePath || "default");
  const unit3 = '[aria-label="Unit3 词条"]';
  const unit3Rows = () => evaluate(scope => document.querySelectorAll(scope + " tbody tr[data-row-id]").length, unit3);
  const previewHeading = 'section[aria-labelledby="xlsx-preview-heading"] h3';
  assert.equal(await evaluate(() => document.querySelector('input[name="title"]').labels[0].textContent.trim()), "编辑名称");
  assert.deepEqual(await evaluate(selector => {
    const heading = document.querySelector(selector);
    const count = heading.nextElementSibling;
    return { title: heading.textContent, count: count.textContent.trim(),
      titleIsLarger: parseFloat(getComputedStyle(heading).fontSize) > parseFloat(getComputedStyle(count).fontSize) };
  }, previewHeading), { title: "新增词表模板", count: "共 3 个单元", titleIsLarger: true });
  assert.deepEqual(await evaluate(() => [...document.querySelectorAll("table th")]
    .map(cell => cell.textContent).filter(text => ["Excel 行号", "行校验"].includes(text))), []);
  assert.deepEqual(await evaluate(scope => {
    const region = document.querySelector(scope);
    const target = region.querySelector("tr[data-row-id]");
    return {
      labels: [...target.querySelectorAll("button")].map(button => button.textContent.trim()),
      accessibleDelete: target.querySelector("button:last-child").getAttribute("aria-label"),
    };
  }, unit3), { labels: ["编辑", "删除"], accessibleDelete: "删除 hello" });
  await command("Emulation.setDeviceMetricsOverride", { width: 360, height: 720, deviceScaleFactor: 1, mobile: true });
  try {
    assert.ok(await evaluate(scope => {
      const region = document.querySelector(scope);
      region.scrollLeft = region.scrollWidth;
      return region.scrollWidth > region.clientWidth && region.scrollLeft > 0 &&
        document.documentElement.scrollWidth <= innerWidth &&
        [...region.querySelectorAll("tr[data-row-id] button")].every(button => {
          const text = document.createRange();
          text.selectNodeContents(button);
          return text.getClientRects().length === 1;
        });
    }, unit3), "窄屏下表格可横向滚动，编辑和删除文字各占一行");
    await click("删除", unit3);
  } finally {
    await command("Emulation.clearDeviceMetricsOverride");
  }
  await until("第三单元的草稿行已删除", async () => await unit3Rows() === 0);
  assert.equal(await evaluate(selector => document.querySelector(selector).nextElementSibling.textContent.trim(),
    previewHeading), "共 3 个单元");
  assert.match(await respondToDialog(false, () => uploadFile(download)), /未保存的编辑将丢失/);
  assert.equal(await unit3Rows(), 0);
  assert.match(await respondToDialog(true, () => uploadFile(invalid)), /未保存的编辑将丢失/);
  await visible("Excel 文件损坏或格式无效");
  assert.equal(await unit3Rows(), 0);
  assert.match(await respondToDialog(true, () => uploadFile(download)), /未保存的编辑将丢失/);
  await until("成功重传后恢复第三单元原始行", async () => await unit3Rows() === 1);
  await fill("title", title);
  await until("编辑名称后立即更新预览标题", () => evaluate((selector, title) =>
    document.querySelector(selector).textContent === title, previewHeading, title));
  const zh = "验收时编辑的中文释义";
  const en = "edited English for acceptance";
  const translation = "哈罗，约翰，你好吗？";
  for (let i = 1; i <= 3; i++) {
    const scope = '[aria-label="Unit' + i + ' 词条"]';
    await click("编辑", scope);
    await present("dialog[open]");
    await fill("英文解释", en, "dialog textarea[name=meaningEn]");
    await fill("中文解释", zh, "dialog textarea[name=meaningZh]");
    await click("保存修改", "dialog");
    await until("草稿显示两项新释义", () => evaluate((scope, zh, en) => {
      const text = document.querySelector(scope)?.innerText;
      return text?.includes(zh) && text.includes(en);
    }, scope, zh, en));
  }
  const beforeSave = await request("/books");
  assert.ok(beforeSave.ok);
  assert.ok(!(await beforeSave.text()).includes(title));
  await fill("title", "");
  await click("确认创建词书");
  await visible("请输入词书名称");
  await visible(en);
  await fill("title", title);
  await click("确认创建词书");
  const bookId = await until("进入新词书详情", () => evaluate(path => {
    const prefix = path + "/books/";
    const id = location.pathname.startsWith(prefix) && location.pathname.slice(prefix.length);
    return id && /^[0-9a-f-]{36}$/.test(id) && id;
  }, basePath));
  await visible(title);
  const { units } = await book(bookId);
  assert.ok(await evaluate(() => Array.from(document.querySelectorAll("button")).some(button => button.textContent === "保存并返回")));
  assert.deepEqual(units.map(unit => unit.name), ["Unit1", "Unit2", "Unit3"]);
  const wordId = units[0].members[0]?.word.id;
  assert.ok(wordId);
  await command("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  assert.ok(await evaluate(() => {
    const row = document.querySelector(".book-detail dl > div");
    const [term, meaning, examples, actions] = row.children;
    const spelling = term.querySelector("strong");
    const [uk, us] = term.querySelectorAll("[aria-label]");
    const rect = el => el.getBoundingClientRect();
    const size = el => parseFloat(getComputedStyle(el).fontSize);
    const [edit, remove] = actions.querySelectorAll("button");
    return rect(spelling).bottom <= rect(uk).top && rect(uk).top === rect(us).top
      && size(spelling) > size(meaning) && Number(getComputedStyle(spelling).fontWeight) >= 700
      && size(uk) === size(meaning) && size(uk) === size(examples)
      && rect(term).right <= rect(meaning).left && rect(meaning).right <= rect(examples).left
      && rect(examples).right <= rect(actions).left && rect(edit).bottom < rect(remove).top;
  }), "导入词的拼写、音标、释义、例句与操作布局");
  await command("Emulation.setDeviceMetricsOverride", { width: 360, height: 720, deviceScaleFactor: 1, mobile: true });
  assert.ok(await evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
    [...document.querySelectorAll(".book-detail button")].every(button => {
      const rect = button.getBoundingClientRect();
      return rect.width > 0 && rect.height >= 24 && rect.right <= innerWidth;
    })), "窄屏操作可触达");
  await command("Emulation.clearDeviceMetricsOverride");
  for (const unit of units) {
    assert.equal(unit.members.length, 1, unit.name);
    const { id, spelling, meaningZh, meaningEn } = unit.members[0].word;
    assert.deepEqual({ id, spelling, meaningZh, meaningEn },
      { id: wordId, spelling: "hello", meaningZh: zh, meaningEn: en }, unit.name);
    assert.ok(await evaluate((id, zh, en, translation) => {
      const text = document.querySelector('section[aria-labelledby="' + id + '"]')?.innerText;
      return [zh, en, translation].every(value => text?.includes(value));
    }, unit.id, zh, en, translation), unit.name);
  }

  setScenario("新词学习、跨单元释义修改和到期复习");
  await bookAction({ action: "set-enabled", bookId: "sat", enabled: false });
  await click("启用词书");
  await visible("停用词书");
  await navigate(basePath + "/learn");
  await visible("学习 1 / 1");
  await browseAndStartRound(roundBrowser, readRound, async () => {
    for (const text of ["hello", zh, en, translation]) await visible(text);
  });
  await passRound(roundBrowser, readRound, { hello: zh });
  await click("再学一组");
  await visible("暂无待学新词");
  await navigate(basePath + "/books/" + bookId);
  await click("编辑 hello 的释义", 'section[aria-labelledby="' + units[0].id + '"]');
  const updatedZh = "保存后统一修改的释义";
  await fill("中文解释", updatedZh, "textarea[name=meaningZh]");
  await click("保存释义");
  await until("三处单元同时显示修改后的释义", () => evaluate((ids, text) => ids.every(id =>
    document.querySelector('section[aria-labelledby="' + id + '"]')?.innerText.includes(text)), units.map(unit => unit.id), updatedZh));
  await navigate(basePath + "/learned");
  await visible(updatedZh);
  const fixture = new DatabaseSync(database);
  try {
    assert.equal(fixture.prepare('UPDATE "WordProgress" SET dueOn = ? WHERE wordId = ?').run("2000-01-01", wordId).changes, 1);
  } finally {
    fixture.close();
  }
  await navigate(basePath + "/review");
  await answerReview("hello", updatedZh, en, translation);

  setScenario("已有旧词书仍可浏览和学习");
  const legacyTitle = "既有旧格式词书";
  const legacyId = (await bookAction({ action: "create", title: legacyTitle })).id;
  await bookAction({ action: "add-word", bookId: legacyId, spelling: "legacyproof", meaning: "旧释义" });
  await bookAction({ action: "set-enabled", bookId, enabled: false });
  await bookAction({ action: "set-enabled", bookId: legacyId, enabled: true });
  await navigate(basePath + "/books/" + legacyId);
  await visible(legacyTitle);
  await visible("未分单元");
  await visible("旧释义");
  await navigate(basePath + "/learn");
  await visible("学习 1 / 1");
  await browseAndStartRound(roundBrowser, readRound, async () => {
    await visible("legacyproof");
    await visible("旧释义");
  });
  await passRound(roundBrowser, readRound, { legacyproof: "旧释义" });

  setScenario("离开拼写框确认重匹配，首次 503 后保留原稿并重试");
  const matchTitle = "spelling-rematch";
  const matchFile = join(workspace, matchTitle + ".xlsx");
  await writeFile(matchFile, workbook([["重匹配", sheet(header,
    row(2, inline("A2", "original-word"), inline("D2", "原释义"),
      inline("F2", "Old example."), inline("G2", "旧译文")),
    row(5, inline("A5", "another-original"), inline("D5", "另一释义"),
      inline("F5", "Another example."), inline("G5", "另一译文")))]]));
  await navigate(href);
  const importPath = basePath + "/api/import/xlsx";
  const confirmPath = importPath + "/confirm";
  await evaluate(path => {
    const originalFetch = window.fetch;
    const capture = window.spellingAcceptance = { originalFetch, requests: [] };
    window.fetch = async (resource, options) => {
      const target = new URL(resource instanceof Request ? resource.url : resource, location.href);
      if (target.pathname === path + "/match") {
        const spelling = target.searchParams.get("spelling");
        capture.requests.push(spelling);
        if (spelling === "predict" && capture.requests.filter(value => value === "predict").length === 1) {
          return new Response(null, { status: 503 });
        }
        if (spelling === "held-match") {
          return new Promise((_, reject) => {
            const signal = options?.signal;
            signal?.addEventListener("abort", () => {
              capture.aborted = (capture.aborted ?? 0) + 1;
              reject(signal.reason);
            }, { once: true });
          });
        }
        const response = await originalFetch(resource, options);
        if (response.ok) capture.match = await response.clone().json();
        return response;
      }
      if (target.pathname === path + "/confirm") capture.confirm = JSON.parse(options.body);
      const response = await originalFetch(resource, options);
      if (target.pathname === path && response.ok) capture.preview = await response.clone().json();
      return response;
    };
  }, importPath);
  const dialogValues = () => evaluate(() => {
    const dialog = document.querySelector("dialog[open]");
    if (!dialog) return null;
    return { spelling: dialog.querySelector("input").value,
      fields: [...dialog.querySelectorAll("textarea[name]")].map(input => input.value),
      examples: [...dialog.querySelectorAll("textarea:not([name])")].map(input => input.value) };
  });
  const matchRequests = () => evaluate(() => window.spellingAcceptance.requests);
  const fillSpelling = value => fill("单词", value, "dialog input");
  try {
    await uploadFile(matchFile);
    await visible("解析预览");
    const matchPreview = await until("捕获重匹配预览", () => evaluate(() => window.spellingAcceptance.preview));
    const firstRowId = uploadedRowId(matchPreview, "重匹配", 2);
    const secondRowId = uploadedRowId(matchPreview, "重匹配", 5);
    const originalRow = await snapshot(firstRowId);
    await click("编辑", rowSelector(firstRowId));
    await fill("中文解释", "手工释义", "dialog textarea[name=meaningZh]");
    await fill("英文解释", "manual meaning", "dialog textarea[name=meaningEn]");
    const originalDraft = await dialogValues();
    assert.deepEqual(originalDraft.examples, ["Old example.", "旧译文"]);
    await fillSpelling(" ORIGINAL-WORD ");
    await leaveSpellingWithTab();
    assert.deepEqual(await matchRequests(), []);
    assert.deepEqual(await dialogValues(), { ...originalDraft, spelling: " ORIGINAL-WORD " });
    await fillSpelling("predict");
    assert.match(await respondToDialog(false, leaveSpellingWithTab), /重新匹配/);
    assert.deepEqual(await matchRequests(), []);
    assert.deepEqual(await dialogValues(), originalDraft);
    assert.deepEqual(await snapshot(firstRowId), originalRow);

    await fillSpelling("predict");
    assert.match(await respondToDialog(true, leaveSpellingWithTab), /重新匹配/);
    await visible("重新匹配失败");
    await visible("predict");
    assert.deepEqual(await matchRequests(), ["predict"]);
    assert.deepEqual(await dialogValues(), originalDraft);
    assert.deepEqual(await snapshot(firstRowId), originalRow);
    await evaluate(() => document.querySelector("dialog input").focus());
    await leaveSpellingWithTab();
    assert.deepEqual(await matchRequests(), ["predict"]);
    await click("重试匹配", "dialog");
    await until("匹配结果应用到弹窗", async () => (await dialogValues())?.spelling === "predict");
    const match = await evaluate(() => window.spellingAcceptance.match);
    assert.equal(match.meaningZh, "预测");
    assert.deepEqual(await matchRequests(), ["predict", "predict"]);
    assert.deepEqual(await dialogValues(), {
      spelling: "predict", fields: [match.phoneticUk, match.phoneticUs, match.meaningZh, match.meaningEn], examples: [],
    });
    assert.deepEqual(await snapshot(firstRowId), originalRow);
    await fill("英文解释", "verified after matching", "dialog textarea[name=meaningEn]");
    await click("添加例句", "dialog");
    await fill("例句原文", "New example.", "dialog fieldset fieldset textarea:first-of-type");
    await fill("例句译文", "新译文", "dialog fieldset fieldset label:nth-of-type(2) textarea");
    await click("保存修改", "dialog");
    await until("表格记录新释义与例句", async () => (await snapshot(firstRowId))?.rawTranslations === "新译文");
    assert.deepEqual(await snapshot(firstRowId), {
      spelling: "predict", phoneticUk: match.phoneticUk, phoneticUs: match.phoneticUs, meaningZh: "预测",
      meaningEn: "verified after matching", rawExamples: "New example.", rawTranslations: "新译文",
    });

    const originalUnmatched = await snapshot(secondRowId);
    await click("编辑", rowSelector(secondRowId));
    for (const invalidSpelling of ["", "x".repeat(51)]) {
      await fillSpelling(invalidSpelling);
      await leaveSpellingWithTab();
      await click("保存修改", "dialog");
      await visible("单词须填写 1 至 50 个字符");
      assert.deepEqual(await matchRequests(), ["predict", "predict"]);
      assert.deepEqual(await snapshot(secondRowId), originalUnmatched);
    }
    await fillSpelling("unmatched-preview-word");
    assert.match(await respondToDialog(true, clickRowSaveWithMouse), /重新匹配/);
    await visible("请补填中文解释或英文解释");
    assert.deepEqual(await matchRequests(), ["predict", "predict", "unmatched-preview-word"]);
    assert.deepEqual(await dialogValues(), { spelling: "unmatched-preview-word", fields: ["", "", "", ""], examples: [] });
    assert.deepEqual(await snapshot(secondRowId), originalUnmatched);
    await fill("英式音标", "/kept/", "dialog textarea[name=phoneticUk]");
    await fill("中文解释", "   ", "dialog textarea[name=meaningZh]");
    const emptyMeaningsDraft = await dialogValues();
    assert.deepEqual(emptyMeaningsDraft.fields, ["/kept/", "", "   ", ""]);
    await click("保存修改", "dialog");
    assert.deepEqual(await dialogValues(), emptyMeaningsDraft, "双语释义均空时弹窗应保留编辑");
    assert.deepEqual(await snapshot(secondRowId), originalUnmatched);
    assert.deepEqual(await matchRequests(), ["predict", "predict", "unmatched-preview-word"]);
    await visible("请填写中文解释或英文解释。");
    assert.equal(await evaluate(() => document.querySelector("dialog [role=status]")?.textContent
      .includes("请补填中文解释或英文解释") ?? false), false);

    await fill("中文解释", "手工补齐", "dialog textarea[name=meaningZh]");
    await click("保存修改", "dialog");
    await until("表格记录手工补齐", async () => (await snapshot(secondRowId))?.meaningZh === "手工补齐");
    const chineseOnly = { spelling: "unmatched-preview-word", phoneticUk: "/kept/", phoneticUs: "",
      meaningZh: "手工补齐", meaningEn: "", rawExamples: "", rawTranslations: "" };
    assert.deepEqual(await snapshot(secondRowId), chineseOnly);

    await click("编辑", rowSelector(secondRowId));
    await fill("中文解释", "", "dialog textarea[name=meaningZh]");
    await fill("英文解释", "manual definition", "dialog textarea[name=meaningEn]");
    await click("保存修改", "dialog");
    await until("原始第 5 行记录英文释义", async () => (await snapshot(secondRowId))?.meaningEn === "manual definition");
    const savedRow = { ...chineseOnly, meaningZh: "", meaningEn: "manual definition" };
    assert.deepEqual(await snapshot(secondRowId), savedRow);

    const dismissWithEscape = async () => {
      const key = { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 };
      await command("Input.dispatchKeyEvent", { type: "keyDown", ...key });
      await command("Input.dispatchKeyEvent", { type: "keyUp", ...key });
    };
    for (const [attempt, dismiss] of [dismissWithEscape, () => click("取消", "dialog")].entries()) {
      await click("编辑", rowSelector(secondRowId));
      await fillSpelling("held-match");
      assert.match(await respondToDialog(true, leaveSpellingWithTab), /重新匹配/);
      await visible("正在匹配…");
      assert.ok(await evaluate(() => document.querySelector("dialog button[type=submit]").matches(":disabled")));
      await dismiss();
      assert.equal(await dialogValues(), null, "匹配未返回时仍可取消");
      assert.equal(await evaluate(() => window.spellingAcceptance.aborted), attempt + 1);
      assert.deepEqual(await snapshot(secondRowId), savedRow);
    }

    await click("确认创建词书");
    const captured = await until("记录上传与确认标识", () => evaluate(() => {
      const { preview, confirm } = window.spellingAcceptance;
      return confirm && { preview, confirm };
    }));
    assert.equal(captured.confirm.previewId, captured.preview.previewId);
    assert.deepEqual(captured.confirm.units.map(unit => [unit.id, unit.rows.map(row => row.id)]),
      captured.preview.units.map(unit => [unit.id, unit.rows.map(row => row.id)]));
    const matchedBook = await until("原预览建书成功", () => evaluate(path => {
      const id = location.pathname.slice((path + "/books/").length);
      return /^[0-9a-f-]{36}$/.test(id) && id;
    }, basePath));
    assert.equal((await book(matchedBook)).title, matchTitle);
    console.log("08 Chromium " + (basePath || "/") + ": empty meanings blocked, Chinese-only and English-only rows saved, original preview confirmed.");
  } finally {
    await evaluate(() => {
      if (!window.spellingAcceptance) return;
      window.fetch = window.spellingAcceptance.originalFetch;
      delete window.spellingAcceptance;
    });
  }

  setScenario("确认前可修正草稿问题");
  const draftTitle = "draft-diagnostics";
  const draftFile = join(workspace, draftTitle + ".xlsx");
  const capacityRows = Array.from({ length: 300 }, (_, index) => {
    const line = index + 2;
    return row(line, inline("A" + line, "capacity-" + line), inline("E" + line, "fixture meaning"));
  });
  await writeFile(draftFile, workbook([
    ["行校验", sheet(header,
      row(2, inline("A2", "unmatched-preview-word")),
      row(5, inline("A5", "same"), inline("D5", "同义")),
      row(8, inline("A8", "SAME"), inline("D8", "同义")),
      row(10, inline("D10", "待删除的缺拼写词条")))],
    ["容量校验", sheet(header, ...capacityRows, row(302, inline("E302", "fixture meaning")))],
  ]));
  await navigate(href);
  await evaluate(path => {
    const originalFetch = window.fetch;
    const capture = window.draftAcceptance = {};
    window.fetch = async (resource, options) => {
      const pathname = new URL(resource, location.href).pathname;
      if (pathname === path + "/confirm") capture.confirm = JSON.parse(options.body);
      const response = await originalFetch(resource, options);
      if (pathname === path && response.ok) capture.preview = await response.clone().json();
      return response;
    };
  }, importPath);
  await uploadFile(draftFile);
  await visible("解析预览");
  const draftPreview = await until("捕获待修正预览", () => evaluate(() => window.draftAcceptance.preview));
  const missingMeaningId = uploadedRowId(draftPreview, "行校验", 2);
  const originalWordId = uploadedRowId(draftPreview, "行校验", 5);
  const duplicateId = uploadedRowId(draftPreview, "行校验", 8);
  const invalidRemovedId = uploadedRowId(draftPreview, "行校验", 10);
  const missingSpellingId = uploadedRowId(draftPreview, "容量校验", 302);
  const removedId = uploadedRowId(draftPreview, "容量校验", 2);
  assert.match(await issues(missingMeaningId), /请填写中文解释或英文解释/);
  assert.equal(await issues(originalWordId), "");
  assert.match(await issues(duplicateId), /同单元.*重复/);
  assert.match(await issues(missingSpellingId), /请填写单词/);
  const unitError = "「容量校验」超过每单元 300 词的上限。";
  assert.equal(await evaluate(value => document.body.innerText.includes(value), unitError), false);
  assert.equal(await evaluate(path => performance.getEntriesByType("resource")
    .some(entry => new URL(entry.name).pathname === path), confirmPath), false);
  const beforeDraftSave = await request("/books");
  assert.ok(beforeDraftSave.ok);
  assert.ok(!(await beforeDraftSave.text()).includes(draftTitle));

  const draftRowIds = unit => evaluate(name => [...document.querySelectorAll(
    `[aria-label="${name} 词条"] tr[data-row-id]`,
  )].map(entry => entry.dataset.rowId), unit);
  const otherIssues = await Promise.all([missingMeaningId, duplicateId].map(issues));
  assert.match(await issues(invalidRemovedId), /请填写单词/);
  assert.equal(await evaluate(selector => document.querySelector(selector + " button:last-child").getAttribute("aria-label"),
    rowSelector(invalidRemovedId)), "删除词条");
  await click("删除", rowSelector(invalidRemovedId));
  await until("缺拼写的目标行及其错误已删除", () => evaluate(id =>
    !document.querySelector(`[data-row-id="${id}"], [data-row-error-for="${id}"]`), invalidRemovedId));
  assert.deepEqual(await draftRowIds("行校验"), [missingMeaningId, originalWordId, duplicateId]);
  assert.deepEqual(await Promise.all([missingMeaningId, duplicateId].map(issues)), otherIssues);

  await click("编辑", rowSelector(missingMeaningId));
  await present("dialog[open]");
  await fill("英文解释", "manually supplied", "dialog textarea[name=meaningEn]");
  await click("保存修改", "dialog");
  await until("补齐释义后提示消失", async () => await issues(missingMeaningId) === "");
  const unchangedWord = await snapshot(originalWordId);
  await click("编辑", rowSelector(duplicateId));
  await visible("编辑第 8 行");
  await fill("中文解释", "目标行的新释义", "dialog textarea[name=meaningZh]");
  await click("保存修改", "dialog");
  await until("重复词条修正后提示消失", async () => await issues(duplicateId) === "");
  assert.equal((await snapshot(duplicateId)).meaningZh, "目标行的新释义");
  assert.deepEqual(await snapshot(originalWordId), unchangedWord);

  await click("编辑", rowSelector(missingSpellingId));
  await present("dialog[open]");
  await fill("单词", "predict", "dialog input");
  assert.match(await respondToDialog(true, leaveSpellingWithTab), /重新匹配/);
  await until("补全拼写后可保存", async () => (await dialogValues())?.fields[2] === "预测");
  await click("保存修改", "dialog");
  await visible(unitError);
  assert.equal(await issues(missingSpellingId), "");
  assert.equal((await draftRowIds("容量校验")).length, 301);
  await click("删除", rowSelector(removedId));
  await until("单元恢复至 300 词后提示消失", () =>
    evaluate(value => !document.body.innerText.includes(value), unitError));
  assert.equal((await draftRowIds("容量校验")).length, 300);

  const editedDraftTitle = draftTitle + "-edited";
  await fill("title", editedDraftTitle);
  await click("确认创建词书");
  const confirmedDraft = await until("记录已修正草稿的确认请求", () => evaluate(() => window.draftAcceptance.confirm));
  assert.equal(confirmedDraft.previewId, draftPreview.previewId);
  assert.deepEqual(confirmedDraft.units.map(unit => [unit.id, unit.rows.map(row => row.id)]),
    draftPreview.units.map(unit => [unit.id, unit.rows.filter(row => row.id !== removedId && row.id !== invalidRemovedId).map(row => row.id)]));
  const correctedBookId = await until("原草稿修正后确认成功", () => evaluate(path => {
    const id = location.pathname.slice((path + "/books/").length);
    return /^[0-9a-f-]{36}$/.test(id) && id;
  }, basePath));
  const corrected = await book(correctedBookId);
  assert.equal(corrected.title, editedDraftTitle);
  assert.deepEqual(corrected.units.map(unit => [unit.name, unit.members.length]), [["行校验", 3], ["容量校验", 300]]);
  setScenario("修改已确认词书的名称并原样重试已编辑草稿");
  const renamedDraftTitle = editedDraftTitle + "-renamed";
  await click("修改名称", "header.page-heading");
  await fill("title", renamedDraftTitle, 'dialog[open] input[name="title"]');
  await click("确认", "dialog[open]");
  await until("原词书详情显示新名称", () => evaluate((path, title) =>
    location.pathname === path && document.querySelector("h1")?.textContent === title,
  basePath + "/books/" + correctedBookId, renamedDraftTitle));
  assert.deepEqual(await api(basePath + "/api/import/xlsx/confirm", confirmedDraft), { bookId: correctedBookId });
  assert.deepEqual(await book(correctedBookId), { ...corrected, title: renamedDraftTitle });

  setScenario("真实上传三种换行的合法例句，并保留错配行供修正");
  const pairingFile = join(workspace, "example-pairing.xlsx");
  await writeFile(pairingFile, workbook(exampleLineEndings.map(({ name, xml }) => [name, sheet(header,
    row(5, inline("A5", "example-word"), inline("D5", "已填释义"),
      inline("F5", "First." + xml.repeat(2) + "Second."), inline("G5", "只有一组")),
    row(6, inline("A6", "valid-example-word"), inline("D6", "已填释义"),
      inline("F6", "First." + xml.repeat(2) + "Second."), inline("G6", "第一句" + xml.repeat(2) + "-")))])));
  await navigate(href);
  await evaluate(path => {
    const originalFetch = window.fetch;
    window.examplePairingAcceptance = { originalFetch };
    window.fetch = async (resource, options) => {
      const response = await originalFetch(resource, options);
      if (new URL(resource, location.href).pathname === path && options?.method === "POST") {
        window.examplePairingAcceptance.upload = { status: response.status, preview: await response.clone().json() };
      }
      return response;
    };
  }, importPath);
  try {
    await uploadFile(pairingFile);
    const { status, preview } = await until("捕获例句工作簿上传的 HTTP 响应", () =>
      evaluate(() => window.examplePairingAcceptance.upload));
    assert.equal(status, 200, importPath);
    await visible("解析预览");
    for (const { name, text } of exampleLineEndings) {
      const unit = preview.units.find(unit => unit.name === name);
      assert.ok(unit, name);
      const validRow = unit.rows.find(row => row.line === 6);
      assert.ok(validRow, name + " 第 6 行");
      assert.equal(validRow.spelling, "valid-example-word", name);
      assert.equal(validRow.rawExamples, "First." + text.repeat(2) + "Second.", name);
      assert.equal(validRow.rawTranslations, "第一句" + text.repeat(2) + "-", name);
      assert.deepEqual(validRow.errors, [], name);
      assert.deepEqual(validRow.examples, [
        { sentence: "First.", translation: "第一句" },
        { sentence: "Second.", translation: "" },
      ], name);
    }
    console.log("08 HTTP " + (basePath || "/") + ": POST " + importPath + " returned " + status +
      "; LF, CRLF and CR valid examples matched.");

    for (const { name, text } of exampleLineEndings) {
      const uploadedRow = preview.units.find(unit => unit.name === name).rows.find(row => row.line === 5);
      assert.ok(uploadedRow, name + " 第 5 行");
      assert.equal(uploadedRow.examples, null, name);
      assert.equal(uploadedRow.rawExamples, "First." + text.repeat(2) + "Second.", name);
      assert.equal(uploadedRow.rawTranslations, "只有一组");
      assert.match(await issues(uploadedRow.id), /组数不一致/);
      const invalidRow = rowSelector(uploadedRow.id);
      await click("编辑", invalidRow);
      await visible("编辑第 5 行");
      await fill("原始译文", "第一句\n\n-", "dialog label:last-of-type textarea");
      await click("保存修改", "dialog");
      assert.equal(await evaluate(() => Boolean(document.querySelector("dialog[open]"))), false, name + " 应成功配对");
      assert.equal(await issues(uploadedRow.id), "", name);
      await click("编辑", invalidRow);
      assert.deepEqual((await dialogValues()).examples, ["First.", "第一句", "Second.", ""], name);
      if (name === "CR") {
        await click("添加例句", "dialog");
        await fill("例句译文", "缺少原文", "dialog fieldset fieldset:last-of-type label:nth-of-type(2) textarea");
        await click("保存修改", "dialog");
        await visible("请填写例句原文或删除空例句");
        assert.deepEqual((await dialogValues()).examples.slice(-2), ["", "缺少原文"]);
        assert.equal(await issues(uploadedRow.id), "");
      }
      await click("取消", "dialog");
    }
  } finally {
    await evaluate(() => {
      window.fetch = window.examplePairingAcceptance.originalFetch;
      delete window.examplePairingAcceptance;
    });
  }

  setScenario("窄视口通过 Tab 验证上传、词书名称、预览表格、弹窗和手录焦点");
  await command("Emulation.setDeviceMetricsOverride", { width: 360, height: 900, deviceScaleFactor: 1, mobile: false });

  async function tabTo(selector, modifiers = 0) {
    for (let step = 0; step < 30; step++) {
      await pressKey("Tab", 9, modifiers);
      if (await evaluate(selector => document.activeElement.matches(selector), selector)) return;
    }
    assert.fail("Tab 无法到达 " + selector);
  }

  async function assertPrimaryOutline(selector) {
    const { focused, focusVisible, width, style, color, primary } = await evaluate(selector => {
      const element = document.querySelector(selector);
      const outline = getComputedStyle(element);
      const probe = document.createElement("span");
      probe.style.color = "var(--color-primary)";
      element.parentElement.append(probe);
      const primary = getComputedStyle(probe).color;
      probe.remove();
      return { focused: element === document.activeElement, focusVisible: element.matches(":focus-visible"),
        width: outline.outlineWidth, style: outline.outlineStyle, color: outline.outlineColor, primary };
    }, selector);
    assert.equal(focused, true, selector);
    assert.equal(focusVisible, true, selector);
    assert.equal(width, "3px", selector + " 焦点描边宽度");
    assert.equal(style, "solid", selector + " 焦点描边线型");
    assert.equal(color, primary, selector + " 焦点描边颜色");
  }

  await navigate(href);
  await tabTo(upload);
  await assertPrimaryOutline(upload);
  await uploadFile(download);
  await visible("解析预览");
  const bookTitle = 'input[name="title"]';
  const previewTable = '[role="region"][aria-label="Unit1 词条"]';
  await tabTo(bookTitle);
  await assertPrimaryOutline(bookTitle);
  await tabTo(previewTable);
  await assertPrimaryOutline(previewTable);
  const tableBounds = await evaluate(selector => {
    const table = document.querySelector(selector);
    const rect = table.getBoundingClientRect();
    const card = table.closest("section").getBoundingClientRect();
    const styles = getComputedStyle(table);
    const outline = parseFloat(styles.outlineWidth) + parseFloat(styles.outlineOffset);
    return { scrollWidth: table.scrollWidth, clientWidth: table.clientWidth, outline,
      top: rect.top - card.top, right: card.right - rect.right, bottom: card.bottom - rect.bottom,
      left: rect.left - card.left, inViewport: rect.left - outline >= 0 && rect.right + outline <= innerWidth };
  }, previewTable);
  assert.ok(tableBounds.scrollWidth > tableBounds.clientWidth,
    "窄视口下表格应有横向溢出：" + JSON.stringify(tableBounds));
  assert.ok(tableBounds.inViewport, "焦点描边须位于视口内");
  for (const edge of ["top", "right", "bottom", "left"]) {
    assert.ok(tableBounds[edge] >= tableBounds.outline, "卡片应给焦点描边保留空间：" + edge);
  }
  const startScroll = await evaluate(selector => document.querySelector(selector).scrollLeft, previewTable);
  await pressKey("ArrowRight", 39);
  await until("向右键滚动预览表格", () =>
    evaluate((selector, before) => document.querySelector(selector).scrollLeft > before, previewTable, startScroll));
  const editButton = previewTable + " tbody button:first-child";
  await pressKey("Tab", 9);
  assert.equal(await evaluate(selector => document.activeElement.matches(selector), editButton), true);
  await tabTo('[role="region"][aria-label="Unit2 词条"]');
  await tabTo(editButton, 8);
  await pressKey(" ", 32);
  await present("dialog[open]");
  await tabTo('dialog textarea[name="phoneticUk"]');
  await pressKey("Tab", 9, 8);
  await assertPrimaryOutline("dialog input");
  const dialogMeaning = 'dialog textarea[name="meaningZh"]';
  await tabTo(dialogMeaning);
  await assertPrimaryOutline(dialogMeaning);
  await pressKey("End", 35);
  const note = "（键盘编辑）";
  await command("Input.insertText", { text: note });
  await tabTo('dialog button[type="submit"]');
  await pressKey(" ", 32);
  await until("键盘保存弹窗释义", () => evaluate((selector, note) =>
    !document.querySelector("dialog[open]") && document.querySelector(selector).innerText.includes(note), previewTable, note));

  await navigate(basePath + "/books/" + legacyId);
  for (const field of ["meaningZh", "meaningEn"]) {
    const input = '.book-form-fields input[name="' + field + '"]';
    await tabTo(input);
    await assertPrimaryOutline(input);
  }
  console.log("08 Chromium " + (basePath || "/") +
    ": template, upload, spelling rematch, example pairing, draft validation, units, bilingual edit, learn, review, legacy book, keyboard focus.");
});
