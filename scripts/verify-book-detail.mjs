import assert from "node:assert/strict";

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
    await click("保存并返回");
    await visible(text);
    assert.equal(await path(), expected);
  }
  async function hold(method, action, { fail = false, page = detail, whilePending = () => blocked("正在保存", page) } = {}) {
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
    if (fail) await visible("临时写入失败");
  }
  await navigate(detail);
  assert.ok(await evaluate(() => {
    const title = document.querySelector("h1");
    const status = title.nextElementSibling;
    const [enable, remove] = document.querySelectorAll("header.page-heading button");
    return status.textContent === "未启用" && parseFloat(getComputedStyle(status).fontSize) < parseFloat(getComputedStyle(title).fontSize)
      && enable.getBoundingClientRect().top === remove.getBoundingClientRect().top;
  }));
  await fill("spelling", "detail-draft");
  await fill("meaningEn", "draft content");
  await hold("POST", () => click("添加词条"), { fail: true });
  await blocked("请先处理");
  assert.equal(await evaluate(() => document.querySelector("[name=meaningEn]").value), "draft content");
  await hold("POST", () => click("添加词条"));
  await visible("词条已添加");
  await leave();
  await api("/api/books", { action: "add-word", bookId: id, spelling: "second", meaningZh: "第二" });
  await navigate(detail);

  await click("编辑 detail-draft 的释义");
  await fill("释义", "pending edit", "textarea[name=meaningEn]");
  await click("编辑 second 的释义");
  await fill("第二行释义", "另一个草稿", '[aria-label="second 的词条操作"] textarea[name=meaningZh]');
  await blocked("请先处理");
  await click("取消");
  await blocked("请先处理");
  await click("取消");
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
  await fill("query", "predict");
  await leave();
  await navigate(detail);
  await fill("query", "predict");
  await hold("GET", () => click("搜索"), { whilePending: leave });

  await api("/api/words", { bookId: id, wordId: "system-predict" });
  await navigate(detail);
  await fill("query", "predict");
  await click("搜索");
  await hold("POST", () => click("添加 predict"));
  await visible("这本词书已有 predict");
  await leave();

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
