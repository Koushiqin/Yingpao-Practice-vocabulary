import assert from "node:assert/strict";
import test from "node:test";

const site = (process.env.TEST_ORIGIN ?? "http://127.0.0.1:3000") + (process.env.VOCAB_BASE_PATH ?? "");
const basePath = new URL(site).pathname.replace(/\/$/, "");
const request = (path, options) => fetch(site + path, { ...options, signal: AbortSignal.timeout(15_000) });

test("词书上传入口切换到 Excel，旧页面跳转到新页面", async () => {
  const books = await request("/books");
  assert.ok(books.ok);
  const html = await books.text();
  assert.ok(html.includes('href="' + basePath + '/books/import/xlsx"'));
  assert.ok(!html.includes('href="' + basePath + '/books/import"'));
  const oldPage = await request("/books/import", { redirect: "manual" });
  assert.equal(oldPage.status, 308);
  assert.equal(oldPage.headers.get("location"), basePath + "/books/import/xlsx");
});

test("旧 CSV 和 TXT 的预览、确认请求已退役，Excel 端点也拒绝旧格式", async () => {
  for (const [name, contents] of [
    ["legacy.csv", "word,meaning\r\nlegacyproof,旧释义\r\n"],
    ["legacy.txt", "legacyproof\t旧释义\r\n"],
  ]) {
    const excel = await request("/api/import/xlsx", { method: "POST", headers: { "x-file-name": name }, body: contents });
    assert.equal(excel.status, 400);
    assert.match((await excel.json()).error, /请选择 \.xlsx/);
    for (const action of ["preview", "confirm"]) {
      const form = new FormData();
      form.set("file", new File([contents], name));
      form.set("action", action);
      form.set("confirmationId", "old-confirmation");
      form.set("title", "旧格式应拒绝");
      const legacy = await request("/api/import", { method: "POST", body: form });
      assert.equal(legacy.status, 410, name + ": " + action);
      assert.match((await legacy.json()).error, /请使用 Excel 上传入口/);
    }
  }
});
