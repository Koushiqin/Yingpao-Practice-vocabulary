import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

test("演示账号查看已学词", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "vocab-learned-"));
  process.env.DATABASE_URL = "file:" + join(dir, "learned.db").replaceAll("\\", "/");
  process.env.VOCAB_LEARNING_TIME_ZONE = "Asia/Shanghai";
  let db;
  t.after(async () => {
    await db?.$disconnect();
    await rm(dir, { recursive: true });
  });
  execFileSync(process.execPath, ["scripts/migrate.mjs"]);
  execFileSync(process.execPath, ["--import", "tsx", "prisma/seed.ts"]);
  ({ db } = await import("../lib/db.ts"));

  async function learned(query = "") {
    const { GET } = await import("../app/api/learned/route.ts");
    const response = await GET(new Request("http://localhost/api/learned" + query));
    assert.equal(response.status, 200);
    return response.json();
  }

  const firstLearnedAt = "2027-01-03T08:00:00.000Z";
  await db.wordProgress.update({
    where: { userId_wordId: { userId: "demo", wordId: "system-evidence" } },
    data: { firstLearnedAt: "2027-01-02T08:00:00.000Z", dueOn: null },
  });
  await db.wordProgress.update({
    where: { userId_wordId: { userId: "demo", wordId: "system-contrast" } },
    data: { firstLearnedAt: "2027-01-01T08:00:00.000Z", dueOn: null },
  });
  await db.wordProgress.create({
    data: { userId: "demo", wordId: "system-predict", firstLearnedAt, dueOn: "2027-01-04" },
  });

  await t.test("跨书共享词条只出现一次，默认按首次完成时间倒序", async () => {
    const { items } = await learned();
    assert.deepEqual(items.map(({ spelling }) => spelling), ["predict", "evidence", "contrast"]);
    assert.deepEqual(items[0], { wordId: "system-predict", spelling: "predict", meaning: "预测", firstLearnedAt });
  });

  await t.test("按所属词书筛选，停用词书仍显示其已学词", async () => {
    const spellings = async (bookId) => (await learned("?bookId=" + bookId)).items.map(({ spelling }) => spelling);
    assert.deepEqual(await spellings("sat"), ["predict", "evidence", "contrast"]);
    assert.deepEqual(await spellings("toefl"), ["predict", "contrast"]);
    assert.deepEqual(await spellings("demo-custom"), ["predict"]);
    assert.deepEqual(await spellings("不存在"), []);
  });

  await t.test("可按时间正序或按不区分大小写的英文字母排序", async () => {
    const spellings = async (sort) => (await learned("?sort=" + sort)).items.map(({ spelling }) => spelling);
    assert.deepEqual(await spellings("oldest"), ["contrast", "evidence", "predict"]);
    await db.word.create({
      data: {
        id: "custom-predict-fixture", spelling: "Predict", meaning: "预言",
        progress: { create: { userId: "demo", firstLearnedAt } },
      },
    });
    assert.deepEqual(await spellings("alphabetical"), ["contrast", "evidence", "Predict", "predict"]);
    assert.deepEqual((await learned("?bookId=toefl&sort=oldest")).items.map(({ spelling }) => spelling), ["contrast", "predict"]);
  });

  await t.test("同一完成时间的词条分页时不会重复或遗漏", async () => {
    await db.$transaction(async (tx) => {
      for (let index = 1; index <= 21; index++) {
        const spelling = "paged-" + String(index).padStart(2, "0");
        await tx.word.create({ data: {
          id: spelling, spelling, meaning: "分页词条",
          memberships: { create: { bookId: "demo-custom" } },
          progress: { create: { userId: "demo", firstLearnedAt } },
        } });
      }
    });
    const query = "?bookId=demo-custom";
    const first = await learned(query);
    const second = await learned(query + "&page=2");
    assert.equal(first.items.length, 20);
    assert.equal(first.hasNextPage, true);
    assert.equal(second.hasNextPage, false);
    assert.deepEqual(second.items.map(({ spelling }) => spelling), ["paged-21", "predict"]);
    assert.equal(new Set([...first.items, ...second.items].map(({ wordId }) => wordId)).size, 22);
  });

  await t.test("首页提供已学词入口，页面保留筛选和排序", async () => {
    const { default: HomePage } = await import("../app/page.tsx");
    const { default: LearnedPage } = await import("../app/learned/page.tsx");
    assert.match(renderToStaticMarkup(await HomePage()), /href="\/learned">全部已学/);
    const markup = renderToStaticMarkup(await LearnedPage({
      searchParams: Promise.resolve({ bookId: "demo-custom", sort: "alphabetical", page: "2" }),
    }));
    assert.match(markup, /<option value="demo-custom" selected="">我的词书/);
    assert.match(markup, /<option value="alphabetical" selected="">英文字母顺序/);
    assert.match(markup, /paged-21/);
    assert.match(markup, /上一页/);
  });

  await t.test("查看已学词不改动首页统计、复习题目或排期", async (t) => {
    const { default: HomePage } = await import("../app/page.tsx");
    const { default: LearnedPage } = await import("../app/learned/page.tsx");
    const { POST: learn } = await import("../app/api/learn/route.ts");
    const { POST: review } = await import("../app/api/review/route.ts");
    t.mock.timers.enable({ apis: ["Date"], now: new Date("2027-01-04T08:00:00Z") });
    await db.wordProgress.update({
      where: { userId_wordId: { userId: "demo", wordId: "custom-predict-fixture" } },
      data: { firstLearnedAt: "2027-01-04T00:00:00Z" },
    });

    async function study(handler, data) {
      const response = await handler(new Request("http://localhost", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(data),
      }));
      assert.equal(response.status, 200, await response.clone().text());
      return response.json();
    }

    const start = { action: "start" };
    const before = renderToStaticMarkup(await HomePage());
    assert.match(before, /今日已学 <strong>1<\/strong>/);
    assert.match(before, /今日已复习 <strong>0<\/strong>/);
    assert.match(before, /待复习 <strong>1<\/strong>/);
    const learningBefore = await study(learn, start);
    const reviewBefore = await study(review, start);
    assert.equal(reviewBefore.card.wordId, "system-predict");

    await learned();
    await learned("?bookId=toefl&sort=oldest");
    renderToStaticMarkup(await LearnedPage({ searchParams: Promise.resolve({}) }));
    assert.equal(renderToStaticMarkup(await HomePage()), before);
    assert.equal((await study(learn, start)).todayLearned, learningBefore.todayLearned);
    assert.deepEqual(await study(review, start), reviewBefore);

    const { questionId, submissionId, meaning } = reviewBefore.card;
    const passed = await study(review, { action: "answer", questionId, submissionId, answer: meaning });
    assert.equal(passed.dueOn, "2027-01-06");
  });
});
