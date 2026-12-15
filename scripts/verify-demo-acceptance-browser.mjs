import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { withBrowser } from "./verification-browser.mjs";
import { verifyDetailWrites } from "./verify-book-detail.mjs";
import { browseAndStartRound, passRound } from "./verify-learning-round-browser.mjs";

const [origin, workspace, database, basePath, screenshots] = process.argv.slice(2);
assert.match(origin ?? "", /^http:\/\/127\.0\.0\.1:\d+$/);
assert.equal(resolve(database), resolve(workspace, "browser.db"));
assert.ok(["", "/vocabulary"].includes(basePath));
await mkdir(screenshots, { recursive: true });

const db = new DatabaseSync(database);
try {
  await withBrowser(origin, workspace, async ({
    api, click, command, evaluate, fill, navigate, respondToDialog, row, setScenario, until, visible,
  }) => {
    const home = basePath || "/";
    const go = path => navigate(basePath + path);
    const bookAction = body => api(basePath + "/api/books", body);
    const bookDetails = id => api(basePath + "/api/books?id=" + encodeURIComponent(id));
    const toggle = (bookId, enabled) => bookAction({ action: "set-enabled", bookId, enabled });
    const state = (kind = "learn") => api(basePath + "/api/" + kind, { action: "start" });
    const roundsEndpoint = basePath + "/api/learn/rounds";
    const roundsPath = "/learn";
    const readRound = () => api(roundsEndpoint, { action: "resume" });
    const roundBrowser = { click, visible };
    const roundSession = () => evaluate(() => document.querySelector(".study-sheet")?.dataset.sessionId);
    const waitForHome = () => until("保存后返回首页", () => evaluate(path =>
      location.pathname === path || location.pathname === path + "/", home));
    const members = sessionId => db.prepare('SELECT wordId FROM "StudyItem" WHERE sessionId = ? ORDER BY wordId')
      .all(sessionId).map(({ wordId }) => wordId);
    const readProgress = wordId => db.prepare('SELECT dueOn, stage, firstLearnedAt FROM "WordProgress" WHERE userId = ? AND wordId = ?').get("demo", wordId);
    const add = (bookId, spelling, meaningZh) => bookAction({ action: "add-word", bookId, spelling, meaningZh });
    const makeBook = async title => (await bookAction({ action: "create", title })).id;

    async function answerReview(card, correct = true) {
      await until(card.spelling, () => evaluate(spelling =>
        document.querySelector(".study-spelling")?.textContent === spelling, card.spelling));
      if (card.mode === "self-assessment") {
        await click("揭晓释义");
        await click(correct ? "想起来了" : "没想起来");
        await visible(correct ? "自评通过" : "自评未通过");
      } else {
        await click(correct ? card.meaning : card.options.find(option => option !== card.meaning));
        await visible(correct ? "回答正确" : "回答错误");
      }
    }

    async function capture(name) {
      const { data } = await command("Page.captureScreenshot", { format: "png" });
      await writeFile(join(screenshots, name + ".png"), Buffer.from(data, "base64"));
    }

    async function assertHomeStatistics() {
      for (const [width, wraps] of [[1440, false], [240, true]]) {
        await command("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: false });
        await navigate(home);
        const layout = await evaluate(wraps => {
          const title = document.querySelector("#page-title").getBoundingClientRect();
          const streak = [...document.querySelectorAll("main p")].find(p =>
            p.textContent.startsWith("连续学习")).getBoundingClientRect();
          const goal = document.querySelector(".home-stat-line a");
          const pending = document.querySelector('[data-home-stat="pending"]');
          return {
            heading: wraps ? streak.top >= title.bottom : streak.left >= title.right && streak.top < title.bottom,
            rows: [goal, pending].map(second => {
              const dot = second.previousElementSibling.getBoundingClientRect();
              const value = second.getBoundingClientRect();
              const first = second.closest("p").firstElementChild.getBoundingClientRect();
              return {
                wraps: value.top >= first.bottom,
                dotOnSameLine: dot.top === value.top && dot.left < value.left,
                contained: value.right <= second.closest("p").getBoundingClientRect().right,
              };
            }),
          };
        }, wraps);
        assert.equal(layout.heading, true, `连续学习标题布局 ${width}px`);
        assert.deepEqual(layout.rows, Array(2).fill({ wraps, dotOnSameLine: true, contained: true }),
          `学习与复习统计布局 ${width}px`);
      }
      console.log(`Task 03 ${home} 首页统计桌面同行、窄屏换行及间隔点通过`);
    }

    async function assertHomeActions({ hasDue, mobile }) {
      const expectedLinks = [
        ["学新词", basePath + "/learn"],
        ["到期复习", basePath + "/review"],
        ["查看词书", basePath + "/books"],
        ["全部已学", basePath + "/learned"],
        ["老师任务", basePath + "/teacher-tasks"],
      ];
      const homeState = await evaluate(() => {
        const intro = document.querySelector("main .intro");
        const links = [...intro.querySelectorAll(".study-actions a")];
        return {
          links: links.map(link => [link.textContent.trim(), link.getAttribute("href")]),
          colors: links.map(link => {
            const style = getComputedStyle(link);
            return [style.backgroundColor, style.color, style.borderRadius];
          }),
          heights: links.map(link => link.getBoundingClientRect().height),
          rows: new Set(links.map(link => link.getBoundingClientRect().top)).size,
          overflow: document.documentElement.scrollWidth > innerWidth,
          pending: Number(intro.querySelector('[data-home-stat="pending"] strong').textContent),
          reviewed: Number(intro.querySelector('[data-home-stat="reviewed"] strong').textContent),
          notice: [...intro.querySelectorAll("p")].map(p => p.textContent.trim())
            .find(text => text === "今日复习计划已完成" || text === "暂无待复习词") ?? null,
        };
      });
      assert.deepEqual(homeState.links, expectedLinks);
      const blue = ["rgb(39, 83, 224)", "rgb(255, 255, 255)", "12px"];
      const white = ["rgb(255, 255, 255)", "rgb(39, 83, 224)", "12px"];
      assert.deepEqual(homeState.colors, [blue, blue, white, white, white]);
      assert.equal(new Set(homeState.heights).size, 1);
      assert.equal(homeState.overflow, false);
      assert.equal(homeState.rows > 1, mobile);
      assert.equal(homeState.pending > 0, hasDue);
      assert.equal(homeState.reviewed, hasDue ? 0 : 2);
      assert.equal(homeState.notice, hasDue ? null : "今日复习计划已完成");
      if (!mobile) return;

      const focusedLinks = [];
      for (let index = 0; index < 12 && focusedLinks.length < expectedLinks.length; index++) {
        for (const type of ["keyDown", "keyUp"]) {
          await command("Input.dispatchKeyEvent", { type, key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
        }
        const focusedLink = await evaluate(() => {
          const link = document.activeElement;
          if (!link.matches("main .intro .study-actions a")) return null;
          const style = getComputedStyle(link);
          return {
            name: link.textContent.trim(),
            visible: link.matches(":focus-visible") && style.outlineStyle === "solid" && parseFloat(style.outlineWidth) > 0,
          };
        });
        if (focusedLink) focusedLinks.push(focusedLink);
      }
      assert.deepEqual(focusedLinks, expectedLinks.map(([name]) => ({ name, visible: true })));
    }

    setScenario("Task 03 首页统计布局");
    await assertHomeStatistics();
    setScenario("浅蓝主题、移动和桌面布局");
    for (const width of [360, 1440]) {
      await command("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: false });
      for (const [name, path, title] of [
        ["home", home, "备考词书"], ["books", basePath + "/books", "词书"],
        ["learn", basePath + "/learn", "学新词"], ["review", basePath + "/review", "到期复习"],
      ]) {
        await navigate(path);
        await visible(title);
        if (name === "home") await assertHomeActions({ hasDue: true, mobile: width === 360 });
        if (name === "learn" || name === "review") {
          await until("词卡加载", () => evaluate(() => Boolean(document.querySelector(".study-spelling"))));
        }
        if (name === "learn") await visible("学习 1 / 2");
        const style = await evaluate(() => {
          const body = getComputedStyle(document.body);
          const card = document.querySelector(".book-card");
          const button = document.querySelector("main .button");
          const option = document.querySelector("main .study-option");
          return {
            background: body.backgroundColor, text: body.color, overflow: document.documentElement.scrollWidth > innerWidth,
            card: card && [getComputedStyle(card).backgroundColor, getComputedStyle(card).borderRadius],
            button: button && [getComputedStyle(button).backgroundColor, getComputedStyle(button).color, getComputedStyle(button).borderRadius],
            option: option && getComputedStyle(option).borderRadius,
          };
        });
        assert.equal(style.background, "color(srgb 0.938627 0.953529 0.987647)");
        assert.equal(style.text, "rgb(11, 19, 48)");
        assert.equal(style.overflow, false);
        if (name !== "home") assert.deepEqual(style.card, ["color(srgb 0.987451 0.990588 1)", "16px"]);
        if (style.button) assert.deepEqual(style.button, ["rgb(39, 83, 224)", "rgb(255, 255, 255)", "12px"]);
        else assert.equal(style.option, "12px");
        await capture(name + "-" + width);
      }
    }
    setScenario("搜索可见词书、清空搜索及选择创建方式");
    await navigate(home);
    const booksLink = await evaluate(() => Array.from(document.links).find(link => link.textContent.trim() === "查看词书")?.getAttribute("href"));
    assert.equal(booksLink, basePath + "/books");
    await makeBook("SAT 手录");
    await makeBook("验证%_字面");
    await makeBook("验证XY字面");
    db.prepare('INSERT INTO "User" (id, displayName) VALUES (?, ?)').run("search-other", "另一账号");
    db.prepare('INSERT INTO "Book" (id, title, kind, ownerId) VALUES (?, ?, ?, ?)')
      .run("search-private", "SAT 私有", "CUSTOM", "search-other");
    await navigate(booksLink);

    const listedTitles = () => evaluate(() => Array.from(document.querySelectorAll(".book-grid h2"), h2 => h2.textContent));
    const allTitles = await listedTitles();
    assert.ok(allTitles.includes("雅思"));
    assert.ok(!allTitles.includes("SAT 私有"));

    async function pressKey(key, windowsVirtualKeyCode) {
      const event = { key, code: key, windowsVirtualKeyCode };
      await command("Input.dispatchKeyEvent", { type: "keyDown", ...event, text: key === "Enter" ? "\r" : undefined });
      await command("Input.dispatchKeyEvent", { type: "keyUp", ...event });
    }

    async function search(query, keyboard = false) {
      await fill("q", query);
      const marker = await evaluate(() => (window.pendingBookSearch = crypto.randomUUID()));
      if (keyboard) await pressKey("Enter", 13);
      else await evaluate(() => document.querySelector("form:has(input[name=q]) button[type=submit]").click());
      await until("词书搜索结果 " + query, () => evaluate((path, query, marker) =>
        window.pendingBookSearch !== marker && location.pathname === path &&
        new URLSearchParams(location.search).get("q") === query && document.readyState === "complete",
      booksLink, query, marker));
      return listedTitles();
    }

    assert.deepEqual(await search(" sat ", true), ["SAT", "SAT 手录"]);
    assert.deepEqual(await search(" sat "), ["SAT", "SAT 手录"]);
    assert.deepEqual(await search("雅"), ["雅思"]);
    assert.deepEqual(await search("%"), ["验证%_字面"]);
    assert.deepEqual(await search("_"), ["验证%_字面"]);
    assert.deepEqual(await search("搜索不到的词书"), []);
    await visible("没有找到匹配的词书");
    assert.deepEqual(await search("   "), allTitles);
    assert.deepEqual(await search(""), allTitles);

    await click("创建词书");
    await until("创建方式弹窗", () => evaluate(() => Boolean(document.querySelector("dialog[open]"))));
    await visible("手动添加");
    await visible("上传 Excel 文档");
    await pressKey("Escape", 27);
    await until("关闭弹窗并恢复创建按钮焦点", () => evaluate(() =>
      !document.querySelector("dialog[open]") && document.activeElement?.textContent.trim() === "创建词书"));

    await click("创建词书");
    await click("手动添加", "dialog[open]");
    await fill("title", "等待建书结果");
    await evaluate(endpoint => {
      const original = window.fetch;
      window.fetch = async (url, options) => {
        if (url !== endpoint || options?.method !== "POST") return original(url, options);
        window.fetch = original;
        await new Promise(resolve => { window.releaseBookCreation = resolve; });
        return Response.json({ error: "临时建书失败" }, { status: 503 });
      };
    }, basePath + "/api/books");
    await click("创建词书", "dialog[open]");
    await until("建书请求已挂起", () => evaluate(() => Boolean(window.releaseBookCreation)));
    await pressKey("Escape", 27);
    assert.ok(await evaluate(() => document.querySelector("dialog")?.open), "建书请求期间 Escape 保持弹窗打开");
    assert.ok(await evaluate(() => {
      const dialog = document.querySelector("dialog[open]");
      const cancel = Array.from(dialog.querySelectorAll("button")).find(button => button.textContent.trim() === "取消");
      cancel.click();
      return cancel.disabled && dialog.open;
    }), "建书请求期间取消按钮不可用");
    await evaluate(() => window.releaseBookCreation());
    await visible("临时建书失败");
    await click("取消", "dialog[open]");
    await until("建书失败后可以关闭弹窗", () => evaluate(() =>
      !document.querySelector("dialog[open]") && document.activeElement?.textContent.trim() === "创建词书"));

    await click("创建词书");
    await click("手动添加", "dialog[open]");
    await fill("title", "共享进度验收");
    await click("创建词书", "dialog[open]");
    const sharedPath = await until("新词书详情", () => evaluate(prefix =>
      location.pathname.startsWith(prefix) && location.pathname, basePath + "/books/"));
    const shared = sharedPath.split("/").at(-1);
    await visible("共享进度验收");

    setScenario("搜索加入、同页移除再加、改名查找和继续学习");
    await fill("query", "predict");
    await click("搜索");
    await click("添加 predict");
    await visible("已添加 predict。");
    await respondToDialog(true, () => click("移除词条 predict"));
    await click("添加 predict");
    await visible("已添加 predict。");
    const sharedNewTitle = "共享进度词书已改名";
    await click("修改名称", "header.page-heading");
    await fill("title", sharedNewTitle, 'dialog[open] input[name="title"]');
    await click("确认", "dialog[open]");
    await until("同一路径显示改名后的共享词书", () => evaluate((path, title) =>
      location.pathname === path && document.querySelector("h1")?.textContent === title, sharedPath, sharedNewTitle));
    for (const bookId of ["sat", shared]) {
      assert.deepEqual((await bookDetails(bookId)).members.filter(({ word }) => word.spelling === "predict")
        .map(({ word }) => word.id), ["system-predict"]);
    }
    await click("启用词书");
    await visible("停用词书");
    await go("/books?q=" + encodeURIComponent(sharedNewTitle));
    assert.equal(await evaluate((id, title) => {
      const link = document.getElementById(id)?.querySelector("a");
      return link?.textContent === title && link.getAttribute("href");
    }, shared, sharedNewTitle), sharedPath);
    await navigate(home);
    const learnLink = await evaluate(() => [...document.links].find(link =>
      link.textContent.trim() === "学新词")?.getAttribute("href"));
    assert.equal(learnLink, basePath + "/learn");
    await navigate(learnLink);
    await visible("学习 1 / 2");
    const sharedGroup = await readRound();
    assert.deepEqual(members(sharedGroup.sessionId), ["system-predict", "system-sustain"]);
    await browseAndStartRound(roundBrowser, readRound);
    await passRound(roundBrowser, readRound, { predict: "预测", sustain: "维持" });
    await click("再学一组");
    await visible("暂无待学新词");
    for (const bookId of ["sat", shared]) {
      await go("/learned?bookId=" + bookId);
      await row(".learned-sheet", "predict", "预测");
    }
    assert.equal(db.prepare('SELECT count(*) AS count FROM "WordProgress" WHERE userId = ? AND wordId = ?')
      .get("demo", "system-predict").count, 1);

    setScenario("复习提交挂起与保存续做");
    await navigate(home);
    const reviewLink = await evaluate(() => Array.from(document.links).find(link => link.textContent.trim() === "到期复习")?.getAttribute("href"));
    assert.equal(reviewLink, basePath + "/review");
    await navigate(reviewLink);
    const review = await state("review");
    assert.deepEqual(members(review.sessionId), ["system-contrast", "system-evidence"]);
    assert.equal(review.card.wordId, "system-contrast");
    assert.equal(review.card.mode, "choice");
    await visible(review.card.spelling);
    const saveReview = "保存进度并返回";
    assert.ok(await evaluate(label => [...document.querySelectorAll("button")]
      .some(button => button.textContent.trim() === label), saveReview), "复习题面提供保存进度并返回");
    await evaluate(endpoint => {
      const original = window.fetch;
      window.fetch = async (url, init) => {
        if (url === endpoint && init?.method === "POST" && JSON.parse(init.body).action === "answer") {
          await new Promise(resolve => { window.releaseReviewAnswer = resolve; });
          window.fetch = original;
        }
        return original(url, init);
      };
    }, basePath + "/api/review");
    await click(review.card.meaning);
    await until("复习提交已挂起", () => evaluate(() => Boolean(window.releaseReviewAnswer)));
    assert.equal(await evaluate(label => {
      const button = [...document.querySelectorAll("button")].find(button => button.textContent.trim() === label);
      button.click();
      return button.disabled;
    }, saveReview), true);
    assert.equal(await evaluate(() => location.pathname), reviewLink);
    await evaluate(() => window.releaseReviewAnswer());
    await visible("回答正确");
    const feedback = await evaluate(() => {
      const style = getComputedStyle(document.querySelector(".study-step .notice[role=status]"));
      return [style.backgroundColor, style.color, style.borderRadius, style.borderTopColor];
    });
    assert.deepEqual(feedback, ["rgb(247, 249, 255)", "rgb(11, 19, 48)", "16px",
      "color(srgb 0.128677 0.270029 0.725914 / 0.385098)"]);
    await capture("review-feedback");

    async function saveAndReenterReview(completed) {
      assert.equal(await evaluate(() => [...document.querySelectorAll(".study-sheet a, .study-sheet button")]
        .some(action => ["返回首页", "结束本组"].includes(action.textContent.trim()))), false);
      await click(saveReview, ".study-sheet");
      await waitForHome();
      await evaluate((endpoint, path) => {
        const original = window.fetch;
        window.resumedReview = null;
        window.fetch = async (url, init) => {
          const response = await original(url, init);
          if (url === endpoint && init?.method === "POST" && JSON.parse(init.body).action === "start") {
            window.fetch = original;
            window.resumedReview = await response.clone().json();
          }
          return response;
        };
        document.querySelector(`main a[href="${path}"]`).click();
      }, basePath + "/api/review", reviewLink);
      const resumed = await until("从首页进入后恢复原复习组", () => evaluate(() => window.resumedReview));
      assert.equal(resumed.sessionId, review.sessionId);
      assert.equal(resumed.completed, completed);
      return resumed.card;
    }

    let due = await saveAndReenterReview(1);
    assert.equal(due.wordId, "system-evidence");
    await visible(due.spelling);
    due = await saveAndReenterReview(1);
    assert.equal(due.wordId, "system-evidence");

    setScenario("复习答错后保存退出并重测");
    await answerReview(due, false);
    await visible("本组稍后会再次测试这个词。");
    assert.deepEqual(await evaluate(() => [...document.querySelectorAll(".study-sheet button")]
      .map(button => button.textContent.trim())), ["继续本组", "保存进度并返回"]);
    const retry = await saveAndReenterReview(1);
    assert.equal(retry.wordId, due.wordId);
    assert.notEqual(retry.submissionId, due.submissionId);
    await answerReview(retry);
    console.log(`Task 04 ${home} · 提交期间阻止退出、原组续做、答错后重测通过`);

    async function assertReviewResult(title, links) {
      await until("焦点位于复习结果标题", () => evaluate(title =>
        document.activeElement?.matches(".study-sheet h2") && document.activeElement.textContent === title, title));
      assert.deepEqual(await evaluate(() => [...document.querySelectorAll(".study-sheet a")]
        .map(link => [link.textContent.trim(), link.getAttribute("href").replace(/\/$/, "") || "/"])), links);
    }

    setScenario("完成最后一题且没有剩余待复习");
    assert.deepEqual(await evaluate(() => [...document.querySelectorAll(".study-sheet button")]
      .map(button => button.textContent.trim())), ["完成"], "完成反馈只提供「完成」操作");
    await click("完成", ".study-sheet");
    const homeDestination = ["返回首页", home];
    await assertReviewResult("今日复习计划已完成", [["学习新词", basePath + "/learn"], homeDestination]);
    await evaluate(() => [...document.querySelectorAll(".study-sheet a")]
      .find(link => link.textContent.trim() === "学习新词").click());
    await until("从复习结果进入学习新词", () => evaluate(path => location.pathname === path, basePath + "/learn"));
    await navigate(home);
    await assertHomeActions({ hasDue: false, mobile: false });
    console.log(`Task 05 ${home} · 末题答错可续做，队列清零时显示结果并进入学新词`);

    setScenario("停用词书后续做同一道题，下一组只从启用书抽取");
    await toggle("sat", false);
    await toggle(shared, false);
    const stopped = await makeBook("待停用词书");
    const kept = await makeBook("保持启用词书");
    const exclusive = await add(stopped, "exclusive", "待停用独有");
    const retained = await add(kept, "retained", "继续启用独有");
    await toggle(stopped, true);
    await toggle(kept, true);
    await go("/learn");
    await visible("学习 1 / 2");
    const current = await readRound();
    assert.deepEqual(members(current.sessionId), [exclusive.id, retained.id].sort());
    const excludedLater = await add(stopped, "excludedlater", "停用后仍待学");
    const includedLater = await add(kept, "includedlater", "启用且仍待学");
    assert.deepEqual(members(current.sessionId), [exclusive.id, retained.id].sort());
    await browseAndStartRound(roundBrowser, readRound);
    const firstBeforeStop = await readRound();
    await go("/books/" + stopped);
    await click("停用词书");
    await visible("未启用");
    await go("/learn");
    await visible("测试 1 / 2");
    assert.deepEqual(await readRound(), firstBeforeStop);
    await passRound(roundBrowser, readRound, { exclusive: "待停用独有", retained: "继续启用独有" });
    await click("再学一组");
    await visible("includedlater");
    const next = await readRound();
    assert.notEqual(next.sessionId, current.sessionId);
    assert.deepEqual(members(next.sessionId), [includedLater.id]);
    assert.equal(readProgress(excludedLater.id), undefined);
    await browseAndStartRound(roundBrowser, readRound);
    await passRound(roundBrowser, readRound, { includedlater: "启用且仍待学" });
    await click("再学一组");
    await visible("暂无待学新词");

    setScenario("编辑释义、移除归属、删除自建词书后仍可复习");
    const removeBook = await makeBook("移除成员验收");
    const deleteTitle = "删除整书验收";
    const deleteBook = await makeBook(deleteTitle);
    const removed = await add(removeBook, "removebrowser", "移除前测试释义");
    const deleted = await add(deleteBook, "deletebrowser", "删书测试释义");
    const today = db.prepare("SELECT date('now', '+8 hours') AS day").get().day;
    const insert = db.prepare('INSERT INTO "WordProgress" (userId, wordId, firstLearnedAt, dueOn, stage) VALUES (?, ?, ?, ?, ?)');
    for (const { id } of [removed, deleted]) insert.run("demo", id, Date.now() - 86_400_000, today, 2);
    const before = [removed, deleted].map(({ id }) => readProgress(id));
    await go("/books/" + removeBook);
    await click("编辑 removebrowser 的释义");
    await fill("meaningZh", "移除后仍可查看", "textarea[name=meaningZh]");
    await click("保存释义");
    await row(".book-detail", "removebrowser", "移除后仍可查看");
    await respondToDialog(true, () => click("移除词条 removebrowser"));
    await until("词条归属已移除", () => evaluate(() => !Array.from(document.querySelectorAll(".book-detail dt"))
      .some(term => term.textContent === "removebrowser")));
    assert.ok(!(await bookDetails(removeBook)).members.some(({ word }) => word.id === removed.id));
    await go("/books/" + deleteBook);
    await respondToDialog(false, () => click("删除词书 " + deleteTitle));
    await click("保存并返回");
    await until("返回词书列表", () => evaluate(path => location.pathname === path, basePath + "/books"));
    await go("/books/" + deleteBook);
    await respondToDialog(true, () => click("删除词书 " + deleteTitle));
    await until("词书已从列表移除", () => evaluate((path, title) =>
      location.pathname === path && !Array.from(document.links).some(link => link.textContent === title), basePath + "/books", deleteTitle));
    assert.equal(db.prepare('SELECT id FROM "Book" WHERE id = ?').get(deleteBook), undefined);
    await go("/learned");
    await row(".learned-sheet", "removebrowser", "移除后仍可查看");
    await row(".learned-sheet", "deletebrowser", "删书测试释义");
    assert.deepEqual([removed, deleted].map(({ id }) => readProgress(id)), before);
    const reviewCapacity = capacity => api(basePath + "/api/sessions", { action: "capacity", kind: "REVIEW", capacity });
    await reviewCapacity(1);
    await go("/review");
    const remaining = await state("review");
    assert.equal(remaining.total, 1);
    assert.ok([removed.id, deleted.id].includes(remaining.card.wordId));
    await answerReview(remaining.card);

    setScenario("仍有待复习，完成统计及下一组分别重试");
    await evaluate(endpoint => {
      const original = window.fetch;
      const calls = window.reviewCompletionCalls = [];
      window.fetch = async (url, init) => {
        if (url === endpoint) {
          const method = init?.method ?? "GET";
          if (method === "GET") {
            calls.push("GET");
            if (calls.length === 1) {
              await new Promise(resolve => { window.releaseReviewSummary = resolve; });
              return Response.json({}, { status: 503 });
            }
          } else if (JSON.parse(init.body).action === "start") {
            calls.push("start");
            if (calls.filter(call => call === "start").length === 1) {
              return Response.json({ message: "暂时无法启动下一组" }, { status: 503 });
            }
          }
        }
        return original(url, init);
      };
    }, basePath + "/api/review");
    const completionCalls = () => evaluate(() => window.reviewCompletionCalls);
    const reviewButtons = () => evaluate(() => [...document.querySelectorAll(".study-sheet button")]
      .map(button => button.textContent.trim()));
    await click("完成", ".study-sheet");
    await until("完成统计请求挂起", () => evaluate(() => Boolean(window.releaseReviewSummary)));
    assert.equal(await evaluate(() => {
      const button = [...document.querySelectorAll(".study-sheet button")].find(button => button.textContent.trim() === "完成");
      button.click();
      return button.disabled;
    }), true);
    assert.deepEqual(await completionCalls(), ["GET"]);
    await evaluate(() => window.releaseReviewSummary());
    await until("统计错误可见", () => evaluate(() => document.querySelector(".study-sheet [role=alert]")?.innerText));
    assert.ok(await evaluate(() => /回答正确|自评通过/.test(document.querySelector(".study-sheet .notice[role=status]")?.innerText)));
    assert.deepEqual(await reviewButtons(), ["完成"]);
    await click("完成", ".study-sheet");
    await assertReviewResult("本组已结束", [homeDestination]);
    assert.deepEqual(await reviewButtons(), ["下一组复习"]);
    assert.deepEqual(await completionCalls(), ["GET", "GET"]);
    await click("下一组复习", ".study-sheet");
    await visible("暂时无法启动下一组");
    assert.ok(await evaluate(() => [...document.querySelectorAll(".study-sheet h2")].some(heading => heading.textContent === "本组已结束")));
    assert.deepEqual(await reviewButtons(), ["重试下一组"]);
    assert.deepEqual(await completionCalls(), ["GET", "GET", "start"]);

    await click("重试下一组", ".study-sheet");
    const nextGroup = await state("review");
    assert.equal(nextGroup.total, 1);
    assert.notEqual(nextGroup.sessionId, remaining.sessionId);
    assert.deepEqual([remaining.card.wordId, nextGroup.card.wordId].sort(), [removed.id, deleted.id].sort());
    await answerReview(nextGroup.card);
    assert.deepEqual(await completionCalls(), ["GET", "GET", "start", "start"]);

    setScenario("结果显示待复习但另一窗口抢先清空队列");
    const makeDue = db.prepare('UPDATE "WordProgress" SET dueOn = ? WHERE userId = ? AND wordId = ?');
    for (const { id } of [removed, deleted]) makeDue.run(today, "demo", id);
    await go("/review");
    const raceGroup = await state("review");
    await answerReview(raceGroup.card);
    await click("完成", ".study-sheet");
    await assertReviewResult("本组已结束", [homeDestination]);

    // Simulate a second window finishing the last queued word while the result remains open.
    const otherGroup = await state("review");
    assert.equal(otherGroup.total, 1);
    assert.notEqual(otherGroup.sessionId, raceGroup.sessionId);
    const { card: otherCard } = otherGroup;
    const identity = { questionId: otherCard.questionId, submissionId: otherCard.submissionId };
    if (otherCard.mode === "self-assessment") {
      await api(basePath + "/api/review", { action: "reveal", ...identity });
      await api(basePath + "/api/review", { action: "self-assess", ...identity, passed: true });
    } else {
      await api(basePath + "/api/review", { action: "answer", ...identity, answer: otherCard.meaning });
    }
    await click("下一组复习", ".study-sheet");
    await until("回到现有的复习空队列状态", () => evaluate(() =>
      document.querySelector(".study-sheet h2")?.textContent === "今日复习计划已完成" &&
      [...document.querySelectorAll(".study-sheet a")].some(link => link.textContent.trim() === "学新词")));
    await reviewCapacity(30);
    console.log(`Task 05 ${home} · 尚有待复习，统计与启动独立重试，队列并发清空后显示空状态`);
    setScenario("详情写入、并行编辑及分页回退");
    await verifyDetailWrites({
      api: (path, body) => api(basePath + path, body), navigate: go,
      click, evaluate, fill, respondToDialog, until, visible,
    }, basePath);

    setScenario("默认新词分轮入口、保存续做及并发开启下一组");
    for (const { bookId } of db.prepare('SELECT "bookId" FROM "EnabledBook" WHERE "userId" = ?').all("demo")) {
      await toggle(bookId, false);
    }
    const roundBook = await makeBook("分轮学习验收");
    const roundMeanings = { roundbird: "鸟类释义", roundfish: "鱼类释义" };
    for (const [spelling, meaningZh] of Object.entries(roundMeanings)) {
      const { id } = await bookAction({ action: "add-word", bookId: roundBook, spelling, meaningZh, meaningEn: "English " + spelling });
      db.prepare('UPDATE "Word" SET "phoneticUk" = ?, "phoneticUs" = ?, "examples" = ? WHERE "id" = ?')
        .run("/uk/", "/us/", JSON.stringify([{ sentence: "Practice " + spelling, translation: "配对译文" }]), id);
      db.prepare('INSERT INTO "WordAnnotation" ("wordId", "start", "end", "kind", "explanation", "source") VALUES (?, ?, ?, ?, ?, ?)')
        .run(id, 0, 5, "ROOT", "词根说明", "browser fixture");
    }
    await toggle(roundBook, true);
    const readRoundQuestion = () => evaluate(() => ({
      spelling: document.querySelector(".study-spelling")?.textContent,
      options: [...document.querySelectorAll(".study-option")].map(button => button.textContent),
    }));
    const saveRoundAndReturn = async () => {
      await click("保存进度并返回");
      await waitForHome();
      await go(roundsPath);
    };
    const redirect = await fetch(origin + basePath + "/learn/rounds", { redirect: "manual" });
    assert.equal(redirect.status, 307);
    assert.equal(new URL(redirect.headers.get("location"), origin).pathname, basePath + roundsPath);
    await navigate(home);
    const learnHref = await evaluate(() => [...document.links]
      .find(link => link.textContent.trim() === "学新词")?.getAttribute("href"));
    assert.equal(learnHref, basePath + roundsPath);
    await navigate(learnHref);
    await visible("学习 1 / 2");
    const initialRound = await roundSession();
    for (const label of ["英式 /uk/", "美式 /us/", "中文解释", "英文解释", "配对译文", "词根说明"]) await visible(label);
    assert.ok(await evaluate(() => [...document.querySelectorAll("button")]
      .find(button => button.textContent === "开始测试").disabled));

    await evaluate(endpoint => {
      const fetchOriginal = window.fetch;
      window.fetch = async (resource, options) => {
        if (new URL(resource, location.href).pathname === endpoint && JSON.parse(options.body).action === "visit") {
          await new Promise(resolve => { window.releaseRoundVisit = resolve; });
        }
        return fetchOriginal(resource, options);
      };
    }, roundsEndpoint);
    await click("下一个");
    await until("翻卡请求已挂起", () => evaluate(() => Boolean(window.releaseRoundVisit)));
    await click("保存进度并返回");
    assert.equal(await evaluate(() => location.pathname), basePath + roundsPath);
    await visible("学习 1 / 2");
    await evaluate(() => window.releaseRoundVisit());
    await waitForHome();
    await go(roundsPath);
    await visible("学习 2 / 2");
    assert.equal(await roundSession(), initialRound);
    await click("上一个");
    await visible("学习 1 / 2");
    await click("开始测试");
    await visible("测试 1 / 2");
    const firstTest = await readRoundQuestion();
    await click(firstTest.options.find(option => option !== roundMeanings[firstTest.spelling]));
    await visible("测试 2 / 2");
    assert.equal(await evaluate(() => document.querySelector(".study-step").innerText.includes("回答错误")), false);
    const secondTest = await readRoundQuestion();
    await saveRoundAndReturn();
    await visible("测试 2 / 2");
    assert.deepEqual(await readRoundQuestion(), secondTest);
    await click(roundMeanings[secondTest.spelling]);
    await visible("错词汇总");
    await visible(firstTest.spelling);
    assert.equal(await evaluate(spelling => document.querySelector(".study-step").innerText.includes(spelling),
      secondTest.spelling), false);
    await saveRoundAndReturn();
    await visible("错词汇总");
    assert.equal(await roundSession(), initialRound);
    await click("继续学习");
    await visible("学习 1 / 1");
    await visible(firstTest.spelling);
    await click("开始测试");
    await visible("测试 1 / 1");
    await click(roundMeanings[firstTest.spelling]);
    await visible("本组完成");
    await go(roundsPath);
    await visible("本组完成");
    assert.equal(await roundSession(), initialRound);
    await add(roundBook, "roundnext", "下一组释义");
    const secondWorkspace = join(workspace, "rounds-second-tab");
    await mkdir(secondWorkspace);
    await withBrowser(origin, secondWorkspace, async secondTab => {
      await secondTab.navigate(basePath + roundsPath);
      await secondTab.visible("本组完成");
      await Promise.all([click("再学一组"), secondTab.click("再学一组")]);
      await Promise.all([visible("roundnext"), secondTab.visible("roundnext")]);
      const nextSession = await roundSession();
      assert.ok(nextSession && nextSession !== initialRound);
      assert.equal(await secondTab.evaluate(() => document.querySelector(".study-sheet")?.dataset.sessionId), nextSession);
    });

    setScenario("旧组保留揭晓状态，保存返回后继续，再学一组切换到分轮");
    await browseAndStartRound(roundBrowser, readRound);
    await passRound(roundBrowser, readRound, { roundnext: "下一组释义" });
    await click("再学一组");
    await visible("暂无待学新词");
    await toggle(roundBook, false);
    const legacyBook = await makeBook("原学习组兼容验收");
    await add(legacyBook, "legacybrowser", "旧题释义");
    await toggle(legacyBook, true);
    const original = await state();
    db.prepare('UPDATE "StudyQuestion" SET options = ? WHERE id = ?').run("[]", original.card.questionId);
    const old = await state();
    await api(basePath + "/api/learn", { action: "reveal", questionId: old.card.questionId, submissionId: old.card.submissionId });
    const revealed = await state();
    await add(legacyBook, "legacynewround", "切换分轮");
    await go("/learn");
    await visible("legacybrowser");
    await visible("旧题释义");
    assert.equal(await evaluate(() => [...document.querySelectorAll("button")].some(button => button.textContent === "结束本组")), false);
    await click("保存进度并返回");
    await waitForHome();
    assert.deepEqual(await readRound(), { phase: "legacy", sessionId: old.sessionId });
    assert.deepEqual(await state(), revealed);
    await go("/learn");
    await visible("旧题释义");
    await click("想起来了");
    await visible("自评通过");
    await click("再学一组");
    await visible("学习 1 / 1");
    await visible("legacynewround");
    assert.notEqual(await roundSession(), old.sessionId);

    setScenario("手动和 Excel 词书改名");
    const template = await readFile(new URL("../public/templates/wordbook.xlsx", import.meta.url));
    const upload = await fetch(origin + basePath + "/api/import/xlsx", {
      method: "POST", headers: { "x-file-name": encodeURIComponent("验收改名前乙.xlsx") }, body: template,
    });
    assert.equal(upload.status, 200, await upload.clone().text());
    const draft = await upload.json();
    const confirmImport = () => api(basePath + "/api/import/xlsx/confirm", draft);
    const { bookId: importedBookId } = await confirmImport();
    const manualTitle = "验收改名前甲";
    const manualBookId = await makeBook(manualTitle);
    const dialog = 'dialog[open]';
    const input = dialog + ' input[name="title"]';
    const manage = "header.page-heading";
    const openRename = async title => {
      await click("修改名称", manage);
      await until("焦点位于预填的词书名称", () => evaluate((selector, name) => {
        const field = document.querySelector(selector);
        return field && document.activeElement === field && field.value === name;
      }, input, title));
    };
    const closedRename = () => until("弹窗关闭且焦点回到改名入口", () => evaluate(selector =>
      !document.querySelector(selector) && document.activeElement?.textContent.trim() === "修改名称", dialog));

    setScenario("390px 改名弹窗布局及无障碍名称");
    await command("Emulation.setDeviceMetricsOverride", { width: 390, height: 900, deviceScaleFactor: 1, mobile: false });
    try {
      await go("/books/" + manualBookId);
      await openRename(manualTitle);
      const { root } = await command("DOM.getDocument");
      const { nodeId } = await command("DOM.querySelector", { nodeId: root.nodeId, selector: input });
      const { nodes } = await command("Accessibility.getPartialAXTree", { nodeId });
      assert.equal(nodes[0].name?.value, "词书名称");

      await fill("title", "", input);
      const layout = await evaluate((inputSelector, dialogSelector) => {
        const field = document.querySelector(inputSelector);
        const buttons = [...document.querySelectorAll(dialogSelector + " form button")];
        const rect = field.getBoundingClientRect();
        return {
          width: innerWidth,
          visibleLabel: [...field.labels].map(label => label.innerText.trim()).join(""),
          placeholder: field.matches(":placeholder-shown") ? field.placeholder : null,
          fontSize: parseFloat(getComputedStyle(field).fontSize),
          height: rect.height,
          gap: Math.min(...buttons.map(button => button.getBoundingClientRect().top)) - rect.bottom,
          buttons: buttons.map(button => {
            const style = getComputedStyle(button);
            return [button.textContent.trim(), style.backgroundColor, style.color,
              style.borderTopColor, style.borderTopStyle, style.borderTopWidth];
          }),
        };
      }, input, dialog);
      assert.equal(layout.width, 390);
      assert.equal(layout.visibleLabel, "", "输入框旁不显示标签文字");
      assert.equal(layout.placeholder, "请输入词书名称");
      assert.ok(layout.fontSize >= 16, "输入文字至少 16px");
      assert.ok(layout.height >= 44, "输入框高度至少 44px");
      assert.ok(layout.gap >= 12, "输入框与操作行至少间隔 12px");
      assert.deepEqual(layout.buttons, ["确认", "取消"].map(name =>
        [name, "rgb(255, 255, 255)", "rgb(39, 83, 224)", "rgb(39, 83, 224)", "solid", "1px"]));
      await click("取消", dialog);
      await closedRename();
      console.log(`Task 01 ${home} · 390px 改名弹窗布局及无障碍名称通过`);
    } finally {
      await command("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    }

    setScenario("手动和 Excel 词书改名");
    for (const [bookId, oldTitle, newTitle] of [
      [manualBookId, manualTitle, "验收改名后甲"],
      [importedBookId, draft.title, "验收改名后乙"],
    ]) {
      const path = "/books/" + bookId;
      await go(path);
      for (const cancel of [
        () => click("关闭", dialog),
        () => click("取消", dialog),
        async () => {
          for (const type of ["keyDown", "keyUp"]) {
            await command("Input.dispatchKeyEvent", { type, key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
          }
        },
      ]) {
        await openRename(oldTitle);
        await fill("title", "应丢弃的草稿", input);
        await cancel();
        await closedRename();
        assert.equal((await bookDetails(bookId)).title, oldTitle);
      }
      await openRename(oldTitle);
      await fill("title", "快速重开前丢弃的草稿", input);
      await evaluate(selector => {
        const cancel = [...document.querySelectorAll(selector + " button")]
          .find(button => button.textContent.trim() === "取消");
        const reopen = [...document.querySelectorAll("header.page-heading button")]
          .find(button => button.textContent.trim() === "修改名称");
        cancel.click();
        reopen.click();
      }, dialog);
      await until("快速重开已完成浏览器绘制", () => evaluate(() => {
        if (!window.renameReopenPainted) requestAnimationFrame(() =>
          requestAnimationFrame(() => { window.renameReopenPainted = true; }));
        return window.renameReopenPainted;
      }));
      assert.equal(await evaluate(selector => document.querySelector(selector).value, input), oldTitle);
      assert.equal(await evaluate(selector => document.activeElement === document.querySelector(selector), input), true);
      await click("取消", dialog);
      await closedRename();
      await openRename(oldTitle);
      await fill("title", newTitle, input);
      await evaluate(endpoint => {
        const original = window.fetch;
        window.fetch = async (url, init) => {
          if (url !== endpoint || init?.method !== "POST" || JSON.parse(init.body).action !== "rename") {
            return original(url, init);
          }
          await new Promise(resolve => { window.releaseRename = resolve; });
          window.fetch = original;
          return Response.json({ error: "临时改名失败" }, { status: 503 });
        };
      }, basePath + "/api/books");
      await click("确认", dialog);
      await until("改名请求已挂起", () => evaluate(() => Boolean(window.releaseRename)));
      assert.deepEqual(await evaluate(selector => [...document.querySelectorAll(selector + " button")]
        .map(button => button.disabled), dialog), [true, true, true]);
      await command("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      await command("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      assert.equal(await evaluate(selector => Boolean(document.querySelector(selector)), dialog), true);
      await evaluate(() => { window.releaseRename(); });
      await visible("临时改名失败");
      assert.equal(await evaluate(selector => document.querySelector(selector).value, input), newTitle);
      await click("确认", dialog);
      await closedRename();
      await until("原路径显示新词书名称", () => evaluate((title, path) =>
        location.pathname === path && document.querySelector("h1")?.textContent === title, newTitle, basePath + path));
      await openRename(newTitle);
      await click("取消", dialog);
      await closedRename();
      await go("/books?q=" + encodeURIComponent(newTitle));
      assert.equal(await evaluate((id, title) => document.getElementById(id)?.textContent === title, bookId, newTitle), true);
      await go("/books?q=" + encodeURIComponent(oldTitle));
      await visible("没有找到匹配的词书");
      await go("/learned?bookId=" + bookId);
      assert.deepEqual(await evaluate(() => {
        const select = document.querySelector('select[name="bookId"]');
        return { id: select.value, title: select.selectedOptions[0].textContent };
      }), { id: bookId, title: newTitle });
    }
    assert.deepEqual(await confirmImport(), { bookId: importedBookId });
    assert.equal((await bookDetails(importedBookId)).title, "验收改名后乙");

    for (const renameAgain of [false, true]) {
      setScenario(renameAgain ? "连续改名时旧刷新迟到" : "详情刷新延迟时重开改名");
      const slowRenameBookId = await makeBook("Before");
      const slowRenamePath = "/books/" + slowRenameBookId;
      await go(slowRenamePath);
      await evaluate(path => {
        const original = window.fetch;
        const refreshes = [];
        window.renameRefreshes = refreshes;
        window.fetch = async (url, init) => {
          const target = new URL(url instanceof Request ? url.url : url, location.origin);
          if (target.pathname !== path || !new Headers(init?.headers ?? url.headers).has("rsc")) {
            return original(url, init);
          }
          const response = await original(url, init);
          await new Promise(resolve => refreshes.push(resolve));
          return response;
        };
        window.restoreRenameRefreshes = () => {
          window.fetch = original;
          refreshes.forEach(release => release());
        };
      }, basePath + slowRenamePath);
      try {
        await openRename("Before");
        await fill("title", "  After  ", input);
        await click("确认", dialog);
        await closedRename();
        await until("第一次详情刷新已挂起", () => evaluate(() => window.renameRefreshes.length === 1));
        assert.equal(await evaluate(() => document.querySelector("h1").textContent), "Before");
        const firstRename = await bookDetails(slowRenameBookId);
        assert.equal(firstRename.id, slowRenameBookId);
        assert.equal(firstRename.title, "After");
        await openRename("After");

        if (renameAgain) {
          await fill("title", "Latest", input);
          await click("确认", dialog);
          await closedRename();
          const latestRename = await bookDetails(slowRenameBookId);
          assert.equal(latestRename.id, slowRenameBookId);
          assert.equal(latestRename.title, "Latest");
          await evaluate(() => window.renameRefreshes[0]());
          await until("第二次详情刷新已挂起", () => evaluate(() => window.renameRefreshes.length === 2));
          await openRename("Latest");
        }
        await fill("title", "Still editing", input);
        await evaluate(index => window.renameRefreshes[index](), renameAgain ? 1 : 0);
        await until("详情显示最近保存的名称", () => evaluate(title =>
          document.querySelector("h1").textContent === title, renameAgain ? "Latest" : "After"));
        assert.equal(await evaluate(selector => document.querySelector(selector).value, input), "Still editing");
        await click("取消", dialog);
        await closedRename();
      } finally {
        await evaluate(() => window.restoreRenameRefreshes());
      }
    }
    console.log(`Task 01 ${home} · 改名焦点、取消、错误重试、快速重开及延迟刷新通过`);
    console.log("Demo browser acceptance passed.");
  });
} finally {
  db.close();
}
