import assert from "node:assert/strict";
import test from "node:test";

const origin = process.env.TEST_ORIGIN ?? "http://127.0.0.1:3000";
const basePath = process.env.VOCAB_BASE_PATH ?? "";

async function page(path) {
  const response = await fetch(origin + path);
  assert.equal(response.status, 200);
  return response.text();
}

test("首页链接到显示已初始化词条的词书列表", async () => {
  const home = await page(basePath + "/");
  assert.ok(home.includes('href="' + basePath + '/books"'));
  const books = await page(basePath + "/books");

  for (const text of ["SAT", "雅思", "托福", "我的词书", "predict", "预测"]) {
    assert.ok(books.includes(text), text);
  }

  const stylesheet = home.match(/href="([^"]+\.css(?:\?[^"]*)?)"/)?.[1];
  assert.ok(stylesheet?.startsWith(basePath + "/_next/"));
  assert.match(await page(stylesheet), /--color-primary/);
});

test("首页可进入学新词", async () => {
  const home = await page(basePath + "/");
  assert.ok(home.includes('href="' + basePath + '/learn"'));
  assert.match(home, /今日已学/);
  assert.match(await page(basePath + "/learn"), /<h1[^>]*>学新词<\/h1>/);
});
