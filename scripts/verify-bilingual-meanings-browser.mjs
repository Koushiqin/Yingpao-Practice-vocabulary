import assert from "node:assert/strict";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { withBrowser } from "./verification-browser.mjs";
import { verifyDetailWrites } from "./verify-book-detail.mjs";
import { browseAndStartRound, passRound } from "./verify-learning-round-browser.mjs";

const [origin, workspace, database] = process.argv.slice(2);
assert.match(origin ?? "", /^http:\/\/127\.0\.0\.1:\d+$/);
assert.equal(resolve(database), resolve(workspace, "browser.db"));

await withBrowser(origin, workspace, async ({
  until, buttonPresent, evaluate, navigate, visible, row, click, fill, api, setScenario, respondToDialog,
}) => {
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
  await row(".book-detail", "predict", "预测");
  assert.ok(await evaluate(() => [...document.querySelectorAll(".book-detail dl > div")].every(entry =>
    entry.querySelector("dt strong") && entry.querySelectorAll("dd").length === 2 && !entry.querySelector("button"))));
  await navigate(detail);
  await fill("spelling", "crisp-browser");
  await click("保存并返回");
  await visible("请先处理");
  assert.equal(await evaluate(() => document.querySelector("[name=spelling]").value), "crisp-browser");
  await click("添加词条");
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
    await click("添加词条");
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
  for (const feedback of ["已添加 predict。", "这本词书已有 predict。"]) {
    await navigate(detail);
    await fill("query", "predict");
    await click("搜索");
    await click("添加 predict");
    await visible(feedback);
  }
  const systemBook = await api("/api/books?id=" + book.id);
  assert.deepEqual(systemBook.members.filter(({ word }) => word.spelling === "predict").map(({ word }) => word.id),
    ["system-predict"]);
  assert.equal(await evaluate(() => document.querySelector('.book-detail [aria-label="编辑 predict 的释义"]') === null), true);
  assert.ok(await evaluate(() => Boolean(document.querySelector('.book-detail [aria-label="移除词条 predict"]'))));
  setScenario("独立草稿、写入挂起、错误和分页回退");
  await verifyDetailWrites({ api, click, evaluate, fill, navigate, respondToDialog, until, visible });
  console.log("01 browser verification passed: capture, learning, legacy edits, review, system-word reuse.");
});
