import assert from "node:assert/strict";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { withBrowser } from "./verification-browser.mjs";
import { assertManagementRow, readDetailManagement, verifyDetailWrites } from "./verify-book-detail.mjs";
import { browseAndStartRound, passRound } from "./verify-learning-round-browser.mjs";

const [origin, workspace, database, basePath = ""] = process.argv.slice(2);
assert.match(origin ?? "", /^http:\/\/127\.0\.0\.1:\d+$/);
assert.equal(resolve(database), resolve(workspace, "browser.db"));
assert.ok(["", "/vocabulary"].includes(basePath));

await withBrowser(origin, workspace, async ({
  until, buttonPresent, evaluate, navigate: navigateTo, visible, row, click, fill,
  api: request, setScenario, respondToDialog, command,
}) => {
  const navigate = path => navigateTo(basePath + path);
  const api = (path, body) => request(basePath + path, body);
  const manualForm = 'form[aria-label="添加词条"]';
  async function edit(spelling, meaning, language) {
    await click("编辑 " + spelling + " 的释义");
    const selector = language === "en" ? "textarea[name=meaningEn]" : "textarea[name=meaningZh]";
    await fill("释义", meaning, selector);
    await click("保存释义");
    await until("释义编辑保存", () => evaluate(() => !document.querySelector(".maintenance-editor")));
  }

  setScenario("空释义提示和三种录入组合");
  const book = await api("/api/books", { action: "create", title: "01 浏览器验收" });
  await api("/api/books", { action: "set-enabled", bookId: "sat", enabled: false });
  const detail = "/books/" + book.id;
  await navigate("/books/sat");
  assertManagementRow(await readDetailManagement(evaluate), ["启用词书", "保存并返回"]);
  await row(".book-detail", "predict", "预测");
  assert.ok(await evaluate(() => [...document.querySelectorAll(".book-detail dl > div")].every(entry =>
    entry.querySelector("dt strong") && entry.querySelectorAll("dd").length === 2 && !entry.querySelector("button"))));
  await navigate(detail);
  await fill("spelling", "crisp-browser");
  await click("保存并返回");
  await visible("请先处理");
  assert.equal(await evaluate(() => document.querySelector("[name=spelling]").value), "crisp-browser");
  await click("添加词条", manualForm);
  await visible("请填写中文解释或英文解释");
  const entries = [
    { spelling: "crisp-browser", zh: "", en: "firm and fresh" },
    { spelling: "forecast-browser", zh: "预告", en: "" },
    { spelling: "station-browser", zh: "车站", en: "a stop" },
  ];
  for (const { spelling, zh, en } of entries) {
    await fill("spelling", spelling);
    await fill("meaningZh", zh);
    await fill("meaningEn", en);
    await click("添加词条", manualForm);
    await row(".book-detail", spelling, zh || en);
  }
  await navigate(detail);
  for (const { spelling, zh, en } of entries) await row(".book-detail", spelling, zh || en);
  assert.ok(await evaluate(() => {
    const term = [...document.querySelectorAll(".book-detail dt")].find(el => el.textContent.trim() === "crisp-browser");
    return term.nextElementSibling.innerText.trim() === "firm and fresh" &&
      term.nextElementSibling.querySelector('[lang="en"]') !== null;
  }));

  setScenario("详情旧编辑及三种词的学习流程");
  await edit("crisp-browser", "fresh and firm", "en");
  await edit("station-browser", "火车站", "zh");
  const expected = new Map([["crisp-browser", "fresh and firm"], ["forecast-browser", "预告"], ["station-browser", "火车站"]]);
  await navigate(detail);
  for (const [spelling, meaning] of expected) await row(".book-detail", spelling, meaning);
  await click("启用词书");
  await visible("停用词书");
  await navigate("/learn");
  await visible("学习 1 / 3");
  const readRound = () => api("/api/learn/rounds", { action: "resume" });
  const roundBrowser = { click, visible };
  const remaining = new Set(expected.keys());
  await browseAndStartRound(roundBrowser, readRound, async ({ spelling }) => {
    assert.ok(remaining.delete(spelling), "Unexpected new word: " + spelling);
    await visible(spelling);
    await visible(expected.get(spelling));
  });
  assert.equal(remaining.size, 0);
  await passRound(roundBrowser, readRound, Object.fromEntries(expected));
  await navigate("/learned");
  for (const [spelling, meaning] of expected) await row(".learned-sheet", spelling, meaning);

  setScenario("已学列表旧编辑及后续复习");
  await click("编辑 crisp-browser 的释义");
  await fill("释义", "discard this", "textarea[name=meaningEn]");
  await click("取消");
  await row(".learned-sheet", "crisp-browser", "fresh and firm");
  await edit("crisp-browser", "pleasantly firm", "en");
  await navigate("/learned");
  await row(".learned-sheet", "crisp-browser", "pleasantly firm");
  const { members } = await api("/api/books?id=" + book.id);
  const crisp = members.find(({ word }) => word.spelling === "crisp-browser").word;
  const station = members.find(({ word }) => word.spelling === "station-browser").word;
  const fixture = new DatabaseSync(database);
  try {
    const meanings = fixture.prepare('SELECT meaning, meaningZh, meaningEn FROM "Word" WHERE id = ?');
    assert.deepEqual({ ...meanings.get(station.id) }, { meaning: "火车站", meaningZh: "火车站", meaningEn: "a stop" });
    assert.equal(fixture.prepare('UPDATE "WordProgress" SET dueOn = ? WHERE wordId = ?')
      .run("2000-01-01", crisp.id).changes, 1);
  } finally {
    fixture.close();
  }
  await navigate("/review");
  await until("仅英文词复习题", () => evaluate(() => document.querySelector(".study-spelling")?.textContent === "crisp-browser"));
  if (await buttonPresent("揭晓释义")) {
    await click("揭晓释义");
    await visible("pleasantly firm");
    await click("想起来了");
    await visible("自评通过");
  } else {
    await click("pleasantly firm");
    await visible("回答正确");
  }

  setScenario("搜索和重复加入同一系统词");
  await navigate(detail);
  await fill("query", "predict");
  await click("搜索");
  await click("添加 predict");
  await visible("已添加 predict。");
  await navigate(detail);
  await fill("query", "predict");
  await click("搜索");
  await until("词书中已有的系统词不可重复添加", () => evaluate(() =>
    document.querySelector('button[aria-label="已添加 predict"]')?.disabled));
  const systemBook = await api("/api/books?id=" + book.id);
  assert.deepEqual(systemBook.members.filter(({ word }) => word.spelling === "predict").map(({ word }) => word.id),
    ["system-predict"]);
  assert.equal(await evaluate(() => document.querySelector('.book-detail [aria-label="编辑 predict 的释义"]') === null), true);
  assert.ok(await evaluate(() => Boolean(document.querySelector('.book-detail [aria-label="移除词条 predict"]'))));
  setScenario("独立草稿、写入挂起、错误和分页回退");
  await verifyDetailWrites({ api, click, evaluate, fill, navigate, respondToDialog, until, visible }, basePath);

  setScenario("系统词搜索桌面对齐与窄屏长释义");
  const longMeaning = "unbrokenmeaning".repeat(18);
  const fixtures = new DatabaseSync(database);
  const original = fixtures.prepare('SELECT meaning FROM "Word" WHERE id = ?').get("system-clarify");
  const setMeaning = fixtures.prepare('UPDATE "Word" SET meaning = ? WHERE id = ?');
  try {
    setMeaning.run(longMeaning, "system-clarify");
    await command("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    await navigate(detail);
    await fill("query", "r");
    await click("搜索");
    await until("同页显示待添加和已添加的系统词", () => evaluate(() =>
      document.querySelector('button[aria-label="添加 clarify"]')?.disabled === false &&
      document.querySelector('button[aria-label="已添加 predict"]')?.disabled));
    const rightEdges = await evaluate(() => {
      const search = document.querySelector('section[aria-labelledby="system-word-heading"]');
      return [...search.querySelectorAll('button[type="submit"], button[aria-label="添加 clarify"], button[aria-label="已添加 predict"]')]
        .map(button => button.getBoundingClientRect().right);
    });
    assert.equal(rightEdges.length, 3);
    assert.ok(Math.max(...rightEdges) - Math.min(...rightEdges) <= 2, `搜索与结果按钮右边缘应对齐，实际为 ${rightEdges}`);

    await command("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await until("390px 视口下内容和按钮完整呈现", () => evaluate(meaning => {
      const action = document.querySelector('button[aria-label="添加 clarify"]');
      const bounds = action.getBoundingClientRect();
      return window.innerWidth === 390 && document.documentElement.scrollWidth <= 390 &&
        action.closest("dd").textContent.includes(meaning) && bounds.left >= 0 && bounds.right <= 390;
    }, longMeaning));
    const management = await readDetailManagement(evaluate);
    assert.deepEqual(management.labels, ["停用词书", "保存并返回", "修改名称", "删除词书"]);
    assert.ok(management.positions.at(-1).top > management.positions[0].top, "窄屏管理按钮应换行");
    assert.ok(management.positions.every(({ top, left }, index, positions) => {
      const previous = positions[index - 1];
      return !previous || top > previous.top || (top === previous.top && left > previous.left);
    }), "换行后管理按钮应保持阅读顺序");
  } finally {
    setMeaning.run(original.meaning, "system-clarify");
    fixtures.close();
    await command("Emulation.clearDeviceMetricsOverride");
  }
  console.log(`Review 3 Task 02 ${basePath || "/"}: system and custom book actions, narrow layout, draft and pending return guards.`);
  console.log("01 browser verification passed: capture, learning, legacy edits, review, system-word reuse.");
});
