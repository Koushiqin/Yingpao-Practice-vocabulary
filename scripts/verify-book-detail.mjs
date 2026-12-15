import assert from "node:assert/strict";

export function readDetailManagement(evaluate) {
  return evaluate(() => {
    const header = document.querySelector("header.page-heading");
    const title = header.querySelector("h1");
    const status = title.nextElementSibling;
    const headerTop = header.getBoundingClientRect().top;
    const buttons = [...header.querySelectorAll("button")].filter(button => button.getClientRects().length);
    return {
      labels: buttons.map(button => button.textContent.trim()),
      positions: buttons.map(button => {
        const { left, top } = button.getBoundingClientRect();
        return { left, top: top - headerTop };
      }),
      status: status.textContent,
      smallerStatus: parseFloat(getComputedStyle(status).fontSize) < parseFloat(getComputedStyle(title).fontSize),
    };
  });
}

export function assertManagementRow({ labels, positions }, expected) {
  assert.deepEqual(labels, expected, "词书详情标题区的操作顺序");
  assert.ok(positions.every(({ top }) => top === positions[0].top), "桌面操作应同行");
  assert.ok(positions.every(({ left }, index) => index === 0 || left > positions[index - 1].left),
    "桌面操作应从左到右排列");
}

// Hold a single API response so return attempts can be exercised during an actual form submission.
export async function verifyDetailWrites({ api, click, evaluate, fill, navigate, respondToDialog, until, visible }, basePath = "") {
  const { id } = await api("/api/books", { action: "create", title: "详情写入验收" });
  const detail = "/books/" + id;
  const path = () => evaluate(base => location.pathname.slice(base.length) + location.search, basePath);
  async function leave() {
    await click("保存并返回");
    await until("返回列表", async () => await path() === "/books");
  }
  async function blocked(text, expected = detail) {
    const { positions } = await readDetailManagement(evaluate);
    await click("保存并返回");
    await visible(text);
    assert.equal(await path(), expected);
    assert.deepEqual((await readDetailManagement(evaluate)).positions, positions, "提示出现时操作位置应保持不变");
    assert.ok(await evaluate(text => {
      const header = document.querySelector("header.page-heading");
      const feedback = [...header.querySelectorAll('[role="status"]')].find(element => element.textContent.includes(text));
      return feedback && [...header.querySelectorAll("button")].every(button =>
        !button.getClientRects().length || feedback.getBoundingClientRect().top >= button.getBoundingClientRect().bottom);
    }, text), "拦截提示应独占管理按钮下方一行");
  }
  async function hold(method, action, {
    fail = false, failureText = "临时写入失败", page = detail, whilePending = () => blocked("正在保存", page),
  } = {}) {
    await evaluate((method, fail) => {
      const fetchOriginal = window.fetch;
      window.releaseDetailWrite = null;
      window.fetch = async (...args) => {
        if ((args[1]?.method || "GET") !== method || !String(args[0]).includes("/api/")) return fetchOriginal(...args);
        window.fetch = fetchOriginal;
        await new Promise(resolve => { window.releaseDetailWrite = resolve; });
        return fail ? Response.json({ error: "临时写入失败" }, { status: 503 }) : fetchOriginal(...args);
      };
    }, method, fail);
    await action();
    await until("请求已挂起", () => evaluate(() => Boolean(window.releaseDetailWrite)));
    await whilePending();
    await evaluate(() => window.releaseDetailWrite());
    if (fail) await visible(failureText);
  }
  async function assertManagement(enabled) {
    const state = await readDetailManagement(evaluate);
    assertManagementRow(state, [enabled ? "停用词书" : "启用词书", "保存并返回", "修改名称", "删除词书"]);
    assert.equal(state.status, enabled ? "已启用" : "未启用");
    assert.equal(state.smallerStatus, true);
  }
  await navigate(detail);
  await assertManagement(false);
  const manualForm = 'form[aria-label="添加词条"]';
  assert.deepEqual(await evaluate(selector => {
    const form = document.querySelector(selector);
    return {
      title: form?.querySelector("h2")?.textContent.trim(),
      submit: form?.querySelector('button[type="submit"]')?.textContent.trim(),
    };
  }, manualForm), { title: "手动添加", submit: "添加" });
  await fill("spelling", "detail-draft");
  await fill("meaningEn", "draft content");
  await hold("POST", () => click("添加词条", manualForm), { fail: true });
  await blocked("请先处理");
  assert.equal(await evaluate(() => document.querySelector("[name=meaningEn]").value), "draft content");
  await hold("POST", () => click("添加词条", manualForm));
  await visible("词条已添加");
  await leave();
  await api("/api/books", { action: "add-word", bookId: id, spelling: "second", meaningZh: "第二" });
  await navigate(detail);

  await click("编辑 detail-draft 的释义");
  await fill("释义", "pending edit", "textarea[name=meaningEn]");
  await click("编辑 second 的释义");
  await fill("第二行释义", "另一个草稿", '[aria-label="second 的词条操作"] textarea[name=meaningZh]');
  await blocked("请先处理");
  await click("取消", ".book-detail");
  await blocked("请先处理");
  await click("取消", ".book-detail");
  await leave();

  await navigate(detail);
  await click("编辑 detail-draft 的释义");
  await fill("释义", "saved edit", "textarea[name=meaningEn]");
  await hold("PATCH", () => click("保存释义"), { fail: true });
  await blocked("请先处理");
  await hold("PATCH", () => click("保存释义"));
  await visible("saved edit");
  await leave();
  await navigate(detail);
  await visible("saved edit");

  await hold("POST", () => click("启用词书"), { fail: true });
  await leave();
  await navigate(detail);
  await hold("POST", () => click("启用词书"));
  await visible("停用词书");
  await assertManagement(true);
  await fill("query", "predict");
  await leave();
  await navigate(detail);
  await fill("query", "predict");
  await hold("GET", () => click("搜索"), { whilePending: leave });

  const searchPredict = async () => {
    await fill("query", "predict");
    await click("搜索");
  };
  const addReady = () => until("predict 可添加", () => evaluate(() =>
    document.querySelector('button[aria-label="添加 predict"]')?.disabled === false));
  const added = () => until("predict 显示已添加", () => evaluate(() =>
    document.querySelector('button[aria-label="已添加 predict"]')?.disabled));
  const removePredict = accept => respondToDialog(accept, () => click("移除词条 predict"));
  const removed = () => until("详情已移除 predict", () => evaluate(() =>
    !document.querySelector('button[aria-label="移除词条 predict"]')));

  await navigate(detail);
  await searchPredict();
  await hold("POST", () => click("添加 predict"));
  await visible("已添加 predict。");
  await added();
  await removePredict(false);
  await added();
  await hold("DELETE", () => removePredict(true), { fail: true });
  await added();
  await fill("query", "r");
  await click("搜索");
  await until("旧结果中的其他系统词原本可添加", () => evaluate(() =>
    document.querySelector('button[aria-label="添加 clarify"]')?.disabled === false));

  await hold("GET", () => removePredict(true), {
    fail: true, failureText: "搜索失败，请重试。", whilePending: removed,
  });
  await visible("结果待更新");
  assert.equal(await evaluate(() => document.querySelector('button[aria-label="添加 clarify"]')?.disabled), true);
  await click("重试");
  await addReady();
  await searchPredict();
  await addReady();
  await click("添加 predict");
  await added();

  const pagination = '[aria-label="系统词搜索分页"]';
  const searchSustain = async () => {
    await fill("query", "sustain");
    await click("搜索");
  };
  const sustainReady = () => until("sustain 可添加", () => evaluate(() =>
    document.querySelector('button[aria-label="添加 sustain"]')?.disabled === false));

  async function withHeldSustain(holdCount, scenario) {
    await evaluate(holdCount => {
      const original = window.fetch;
      const requests = [];
      window.heldSustain = { original, requests };
      window.fetch = async (...args) => {
        const url = new URL(String(args[0]), location.origin);
        if (!url.pathname.endsWith("/api/words") || (args[1]?.method ?? "GET") !== "GET") return original(...args);
        const query = url.searchParams.get("q");
        if (query === "predict" && url.searchParams.get("page") === "1") {
          const response = await original(...args);
          return Response.json({ ...await response.json(), hasNextPage: true });
        }
        if (query !== "sustain") return original(...args);
        const target = [url.searchParams.get("bookId"), query, url.searchParams.get("page")];
        const held = requests.length < holdCount;
        const request = { target };
        requests.push(request);
        const mode = held ? await new Promise(resolve => { request.release = resolve; }) : "live";
        if (mode === "failure") return Response.json({ error: "临时查询失败" }, { status: 503 });
        if (mode === "obsolete") return Response.json({
          items: [{ id: "old-sustain", spelling: "obsolete-sustain", meaning: "旧响应", inBook: true }],
          page: 1, hasNextPage: false,
        });
        return original(...args);
      };
    }, holdCount);
    const waitForRequests = async count => {
      await until(`已发起 ${count} 次 sustain 查询`, () => evaluate(count =>
        window.heldSustain.requests.length >= count, count));
      assert.deepEqual(await evaluate(() => window.heldSustain.requests.map(({ target }) => target)),
        Array.from({ length: count }, () => [id, "sustain", "1"]));
    };
    const release = (index, mode) => evaluate(async (index, mode) => {
      window.heldSustain.requests[index].release(mode);
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }, index, mode);
    try {
      await scenario(waitForRequests, release);
    } finally {
      await evaluate(() => {
        const { original, requests } = window.heldSustain;
        window.fetch = original;
        for (const request of requests) request.release?.("failure");
        delete window.heldSustain;
      });
    }
  }

  await withHeldSustain(2, async (waitForRequests, release) => {
    await searchSustain();
    await waitForRequests(1);
    await removePredict(true);
    await removed();
    await waitForRequests(2);
    await release(1, "live");
    await sustainReady();
    await release(0, "obsolete");
    assert.ok(await evaluate(() =>
      document.querySelector('button[aria-label="添加 sustain"]')?.disabled === false &&
      !document.querySelector('button[aria-label="已添加 obsolete-sustain"]')));
    console.log("Task 08: membership refresh kept the pending search and ignored its obsolete response.");
  });

  await withHeldSustain(1, async (waitForRequests, release) => {
    await searchPredict();
    await addReady();
    assert.equal(await evaluate(selector => document.querySelector(selector + " button")?.disabled, pagination), false);
    await searchSustain();
    await waitForRequests(1);
    await release(0, "failure");
    await visible("搜索失败，请重试。");
    const staleState = await evaluate(selector => ({
      status: document.body.innerText.includes("结果待更新"),
      addDisabled: document.querySelector('button[aria-label="添加 predict"]')?.disabled,
      pageDisabled: document.querySelector(selector + " button")?.disabled,
    }), pagination);
    assert.deepEqual(staleState, { status: true, addDisabled: true, pageDisabled: true });
    await click("重试");
    await waitForRequests(2);
    await sustainReady();
    assert.equal(await evaluate(() => document.body.innerText.includes("结果待更新")), false);
    console.log("Task 08: a failed new query disabled old results and retry restored the requested search.");
  });
  await searchPredict();
  await addReady();
  await click("添加 predict");
  await added();

  // Force a second search page without expanding the demo's system dictionary.
  await evaluate(() => {
    const original = window.fetch;
    window.searchPageRequests = [];
    window.fetch = async (...args) => {
      const url = new URL(String(args[0]), location.origin);
      if (!url.pathname.endsWith("/api/words") || (args[1]?.method ?? "GET") !== "GET") return original(...args);
      const page = url.searchParams.get("page");
      if (page === "1") {
        const response = await original(...args);
        return Response.json({ ...await response.json(), hasNextPage: true });
      }
      const query = url.searchParams.get("q");
      return new Promise(resolve => window.searchPageRequests.push({ query, page, resolve }));
    };
  });
  await searchPredict();
  await click("下一页", pagination);
  await until("翻页查询已挂起", () => evaluate(() => window.searchPageRequests.length === 1));
  await removePredict(true);
  await removed();
  await until("归属重查继续读取第二页", () => evaluate(() => window.searchPageRequests.length === 2));
  assert.deepEqual(await evaluate(() => window.searchPageRequests.map(({ query, page }) => [query, page])),
    [["predict", "2"], ["predict", "2"]]);
  await evaluate(async () => {
    window.searchPageRequests[0].resolve(Response.json({ error: "过期查询" }, { status: 503 }));
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  await added();
  assert.equal(await evaluate(() => document.querySelector('[aria-label="系统词搜索分页"] button')?.disabled), true);
  assert.equal(await evaluate(() => document.body.innerText.includes("搜索失败")), false);
  await evaluate(() => window.searchPageRequests[1].resolve(Response.json({ items: [], page: 2, hasNextPage: false })));
  await visible("第 2 页");
  await click("上一页", pagination);
  await addReady();
  await click("下一页", pagination);
  await until("另一条翻页查询已挂起", () => evaluate(() => window.searchPageRequests.length === 3));
  await fill("query", "sustain");
  await click("搜索");
  await until("新搜索结果已显示", () => evaluate(() =>
    document.querySelector('button[aria-label="添加 sustain"]')?.disabled === false));
  await evaluate(async () => {
    window.searchPageRequests[2].resolve(Response.json({ items: [], page: 2, hasNextPage: false }));
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  assert.ok(await evaluate(() => document.querySelector('button[aria-label="添加 sustain"]')?.disabled === false));

  await searchPredict();
  await addReady();
  await hold("GET", () => click("添加 predict"), { whilePending: async () => {
    await visible("已添加 predict。");
    await until("详情列表已完成刷新", () => evaluate(() =>
      Boolean(document.querySelector('button[aria-label="移除词条 predict"]'))));
    await leave();
  } });

  for (let i = 0; i < 38; i++) {
    await api("/api/books", { action: "add-word", bookId: id, spelling: "zzz" + String(i).padStart(2, "0"), meaningEn: "pagination" });
  }
  const page = detail + "?page=2";
  await navigate(page);
  const remove = () => respondToDialog(true, () => click("移除词条 zzz37"));
  await hold("DELETE", remove, { fail: true, page });
  assert.equal(await path(), page);
  await hold("DELETE", remove, { page });
  await until("成功后回退第一页", async () => await path() === detail + "?page=1");
  await hold("DELETE", () => respondToDialog(true, () => click("删除词书 详情写入验收")), { page: detail + "?page=1" });
  await until("删书后返回列表", async () => await path() === "/books");
}
