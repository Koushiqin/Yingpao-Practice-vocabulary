import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

test("演示账号搜索并复用系统词条", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "vocab-system-search-"));
  process.env.DATABASE_URL = "file:" + join(dir, "words.db").replaceAll("\\", "/");
  process.env.VOCAB_LEARNING_TIME_ZONE = "Asia/Shanghai";
  let db;
  t.after(async () => {
    await db?.$disconnect();
    await rm(dir, { recursive: true });
  });
  execFileSync(process.execPath, ["scripts/migrate.mjs"]);
  execFileSync(process.execPath, ["--import", "tsx", "prisma/seed.ts"]);
  ({ db } = await import("../lib/db.ts"));

  async function search(q, page = 1) {
    const { GET } = await import("../app/api/words/route.ts");
    const query = new URLSearchParams({ q, page: String(page) });
    const response = await GET(new Request("http://localhost/api/words?" + query));
    assert.equal(response.status, 200);
    return response.json();
  }

  async function post(handler, data) {
    const response = await handler(new Request("http://localhost", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(data),
    }));
    return { status: response.status, body: await response.json() };
  }

  await t.test("按拼写搜索系统词并稳定分页，共享系统词只出现一次", async () => {
    await db.$transaction(async (tx) => {
      for (let index = 1; index <= 11; index++) {
        const spelling = "testword" + String(index).padStart(2, "0");
        await tx.word.create({ data: {
          id: "system-" + spelling, spelling, meaning: "分页样例",
          memberships: { create: { bookId: "ielts" } },
        } });
      }
      await tx.word.create({ data: {
        id: "custom-testword", spelling: "Testword01", meaning: "自定义词义",
        memberships: { create: { bookId: "demo-custom" } },
      } });
    });
    const first = await search("  TESTWORD  ");
    const second = await search("testword", 2);
    assert.equal(first.items.length, 10);
    assert.equal(first.hasNextPage, true);
    assert.deepEqual(second.items.map(({ spelling }) => spelling), ["testword11"]);
    assert.equal(second.hasNextPage, false);
    assert.equal(new Set([...first.items, ...second.items].map(({ id }) => id)).size, 11);
    assert.deepEqual((await search("dict")).items, [{ id: "system-predict", spelling: "predict", meaning: "预测" }]);
    assert.deepEqual((await search("%")).items, []);
  });

  await t.test("并发重复添加只成功一次，且只能将系统词加入自己的自建词书", async () => {
    const { POST } = await import("../app/api/words/route.ts");
    const add = (bookId, wordId) => post(POST, { bookId, wordId });
    const results = await Promise.all([add("demo-custom", "system-sustain"), add("demo-custom", "system-sustain")]);
    assert.deepEqual(results.sort((a, b) => a.status - b.status), [
      { status: 200, body: { wordId: "system-sustain", added: false } },
      { status: 201, body: { wordId: "system-sustain", added: true } },
    ]);
    await db.user.create({
      data: { id: "other-user", displayName: "另一个用户", books: { create: { id: "private-book", title: "私人词书", kind: "CUSTOM" } } },
    });
    assert.equal((await add("private-book", "system-predict")).status, 404);
    assert.equal((await add("sat", "system-predict")).status, 404);
    assert.equal((await add("demo-custom", "custom-testword")).status, 404);
    assert.equal((await add("demo-custom", "missing-word")).status, 404);
  });

  await t.test("系统词搜索按当前自建词书的整书归属返回添加状态", async () => {
    const { GET, POST } = await import("../app/api/words/route.ts");
    const { DELETE } = await import("../app/api/books/route.ts");
    const bookId = "membership-search";
    const wordId = "system-predict";
    const otherBookId = "membership-search-other";
    await db.book.createMany({ data: [bookId, otherBookId].map(id => ({
      id, ownerId: "demo", kind: "CUSTOM", title: "搜索归属",
    })) });
    await db.word.create({ data: { id: "custom-predict-search", spelling: "predict", meaning: "自定义解释",
      memberships: { create: { bookId } } } });

    const scoped = id => GET(new Request("http://localhost/api/words?" + new URLSearchParams({ q: "predict", bookId: id })));
    const remove = unitId => DELETE(new Request("http://localhost/api/books?" + new URLSearchParams({
      id: bookId, wordId, ...(unitId ? { unitId } : {}),
    }), { method: "DELETE" }));
    async function expectMembership(id, inBook) {
      const response = await scoped(id);
      assert.equal(response.status, 200);
      assert.deepEqual((await response.json()).items, [{ id: wordId, spelling: "predict", meaning: "预测", inBook }]);
    }

    await expectMembership(bookId, false);
    assert.deepEqual(await post(POST, { bookId, wordId }), { status: 201, body: { wordId, added: true } });
    await expectMembership(bookId, true);
    await expectMembership(otherBookId, false);
    assert.deepEqual(await post(POST, { bookId, wordId }), { status: 200, body: { wordId, added: false } });
    assert.equal((await remove()).status, 200);
    await expectMembership(bookId, false);
    assert.deepEqual(await post(POST, { bookId, wordId }), { status: 201, body: { wordId, added: true } });

    for (const [position, id] of ["first", "second"].entries()) {
      await db.bookUnit.create({ data: { bookId, id, name: id, position } });
      await db.unitWord.create({ data: { bookId, unitId: id, wordId, position: 0 } });
    }
    assert.equal((await remove("first")).status, 200);
    await expectMembership(bookId, true);
    assert.equal((await remove("second")).status, 200);
    await expectMembership(bookId, false);

    for (const id of ["private-book", "sat", "missing-book"]) assert.equal((await scoped(id)).status, 404);
    assert.equal((await scoped("")).status, 400);
    assert.deepEqual((await search("predict")).items, [{ id: wordId, spelling: "predict", meaning: "预测" }]);
  });

  await t.test("跨书共用释义、标注与进度，学习、复习和首页各计一次", async (t) => {
    const { POST: books } = await import("../app/api/books/route.ts");
    const { POST: words } = await import("../app/api/words/route.ts");
    const { POST: learn } = await import("../app/api/learn/route.ts");
    const { POST: review } = await import("../app/api/review/route.ts");
    const { default: HomePage } = await import("../app/page.tsx");
    t.mock.timers.enable({ apis: ["Date"], now: new Date("2027-02-01T03:00:00Z") });
    await db.wordProgress.updateMany({ data: { dueOn: null } });

    async function request(handler, data, status = 200) {
      const response = await post(handler, data);
      assert.equal(response.status, status, JSON.stringify(response.body));
      return response.body;
    }
    const start = { action: "start" };
    const toggle = (bookId, enabled) => request(books, { action: "set-enabled", bookId, enabled });
    async function answer(card) {
      const identity = { questionId: card.questionId, submissionId: card.submissionId };
      if (card.mode === "self-assessment") {
        await request(learn, { action: "reveal", ...identity });
        return request(learn, { action: "self-assess", ...identity, passed: true });
      }
      return request(learn, { action: "answer", ...identity, answer: card.meaning });
    }
    const { id: otherBook } = await request(books, { action: "create", title: "共享进度" }, 201);
    await request(words, { bookId: otherBook, wordId: "system-predict" }, 201);
    await toggle(otherBook, true);
    await toggle("demo-custom", true);

    const first = await request(learn, start);
    assert.equal(first.total, 3);
    const seen = new Set();
    let group = first;
    for (let step = 0; step < first.total; step++) {
      const { card } = group;
      assert.ok(!seen.has(card.wordId));
      seen.add(card.wordId);
      if (card.wordId === "system-predict") {
        assert.equal(card.meaning, "预测");
        assert.deepEqual(card.annotations.map(({ kind }) => kind), ["PREFIX", "ROOT"]);
      }
      const result = await answer(card);
      assert.equal(result.todayLearned, step + 1);
      if (!result.finished) group = await request(learn, start);
    }
    assert.deepEqual(seen, new Set(["system-predict", "system-sustain", "custom-testword"]));
    await toggle("sat", false);
    await toggle("demo-custom", false);
    assert.equal((await request(learn, start)).card, null);
    assert.match(renderToStaticMarkup(await HomePage()), /今日已学 <strong>3<\/strong>/);

    t.mock.timers.setTime(Date.parse("2027-02-02T03:00:00Z"));
    assert.match(renderToStaticMarkup(await HomePage()), /待复习 <strong>3<\/strong>/);
    const due = await request(review, start);
    assert.equal(due.total, 3);
  });
});
