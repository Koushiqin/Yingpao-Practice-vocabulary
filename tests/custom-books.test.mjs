import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("演示账号管理自建词书和新词来源", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "vocab-custom-books-"));
  const databaseUrl = "file:" + join(dir, "books.db").replaceAll("\\", "/");
  const previousUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL = databaseUrl;
  let disconnect;
  t.after(async () => {
    await disconnect?.();
    if (previousUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousUrl;
    await rm(dir, { recursive: true });
  });

  async function post(handler, path, data, expectedStatus = 200) {
    const response = await handler(new Request("http://localhost" + path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(data),
    }));
    assert.equal(response.status, expectedStatus, await response.clone().text());
    return response.json();
  }

  async function books(data, expectedStatus) {
    const { POST } = await import("../app/api/books/route.ts");
    return post(POST, "/api/books", data, expectedStatus);
  }

  function addWord(bookId, spelling, meaning, expectedStatus) {
    return books({ action: "add-word", bookId, spelling, meaning }, expectedStatus);
  }

  async function detail(bookId, view = "") {
    const { GET } = await import("../app/api/books/route.ts");
    const response = await GET(new Request("http://localhost/api/books?id=" + bookId + view));
    assert.equal(response.status, 200);
    return response.json();
  }

  await t.test("创建空词书后可查看，初始为停用", async () => {
    const { GET } = await import("../app/api/books/route.ts");
    execFileSync(process.execPath, ["scripts/migrate.mjs"]);
    execFileSync(process.execPath, ["--import", "tsx", "prisma/seed.ts"]);
    const { db } = await import("../lib/db.ts");
    disconnect = () => db.$disconnect();
    const { id } = await books({ action: "create", title: "  我的新词  " }, 201);
    const detail = await GET(new Request("http://localhost/api/books?id=" + id));
    assert.equal(detail.status, 200);
    const { title, enabled, members } = await detail.json();
    assert.deepEqual({ title, enabled, members }, { title: "我的新词", enabled: false, members: [] });
  });

  await t.test("同书按拼写和释义去重，保留同拼写的独立词条", async () => {
    const original = await addWord("demo-custom", "  Predict  ", " 预测 ", 201);
    const duplicate = await addWord("demo-custom", "pREDICT", "预测", 200);
    assert.equal(duplicate.id, original.id);
    const other = await addWord("demo-custom", "predict", "预言", 201);
    const { GET } = await import("../app/api/books/route.ts");
    const detail = await GET(new Request("http://localhost/api/books?id=demo-custom"));
    const { members } = await detail.json();
    assert.deepEqual(members.map(({ word }) => word).sort((a, b) => a.id.localeCompare(b.id)), [
      { id: original.id, spelling: "Predict", meaning: "预测" },
      { id: other.id, spelling: "predict", meaning: "预言" },
      { id: "system-predict", spelling: "predict", meaning: "预测" },
    ].sort((a, b) => a.id.localeCompare(b.id)));
    await addWord("sat", "predict", "预测", 404);
  });

  await t.test("词书可以独立启用或停用，重复操作保持相同状态", async () => {
    const { GET } = await import("../app/api/books/route.ts");
    const url = "http://localhost/api/books?id=demo-custom";
    for (const enabled of [true, true, false, false]) {
      await books({ action: "set-enabled", bookId: "demo-custom", enabled });
      const detail = await GET(new Request(url));
      assert.equal((await detail.json()).enabled, enabled);
    }
  });

  await t.test("改名只更新自建词书名称，允许同名并拒绝无权改名", async (renameTest) => {
    const { db } = await import("../lib/db.ts");
    await db.user.create({ data: { id: "other-owner", displayName: "其他账号" } });
    await db.book.create({ data: { id: "other-book", title: "其他账号词书", kind: "CUSTOM", ownerId: "other-owner" } });
    const { id } = await books({ action: "create", title: "改名前词书" }, 201);
    await books({ action: "create", title: "同名词书" }, 201);
    await addWord(id, "renamable", "可改名的", 201);
    await books({ action: "set-enabled", bookId: id, enabled: true });
    renameTest.after(() => books({ action: "set-enabled", bookId: id, enabled: false }));
    const original = await detail(id);
    for (const title of ["  同名词书  ", "同名词书"]) {
      assert.deepEqual(await books({ action: "rename", bookId: id, title }), { id, title: "同名词书" });
    }
    assert.deepEqual(await detail(id), { ...original, title: "同名词书" });
    const systemBook = await detail("sat");
    for (const bookId of ["sat", "other-book", "missing-book"]) {
      assert.deepEqual(await books({ action: "rename", bookId, title: "新名" }, 404), { error: "找不到自建词书。" });
    }
    assert.deepEqual(await detail("sat"), systemBook);
    for (const data of [{ bookId: id, title: "  " }, { bookId: "", title: "新名" }, { bookId: id, title: 123 }]) {
      assert.deepEqual(await books({ action: "rename", ...data }, 400), { error: "请选择词书并输入词书名称。" });
    }
  });

  await t.test("Excel 词书改名后原草稿仍可重试，改写原草稿标题仍冲突", async () => {
    const upload = await import("../app/api/import/xlsx/route.ts");
    const confirm = await import("../app/api/import/xlsx/confirm/route.ts");
    const template = await readFile(new URL("../public/templates/wordbook.xlsx", import.meta.url));
    const preview = await upload.POST(new Request("http://localhost/api/import/xlsx", {
      method: "POST", headers: { "x-file-name": "rename.xlsx" }, body: template,
    }));
    assert.equal(preview.status, 200);
    const draft = await preview.json();
    const confirmDraft = (data, status) => post(confirm.POST, "/api/import/xlsx/confirm", data, status);
    const { bookId } = await confirmDraft(draft);
    const original = await detail(bookId, "&view=units");
    const title = "已改名的 Excel 词书";
    await books({ action: "rename", bookId, title });
    assert.deepEqual(await confirmDraft(draft), { bookId });
    await confirmDraft({ ...draft, title }, 409);
    assert.deepEqual(await detail(bookId, "&view=units"), { ...original, title });
  });

  await t.test("启用后抽取自建词，停用后下一组只抽取其余启用来源", async () => {
    const { POST } = await import("../app/api/learn/route.ts");
    const learn = (data) => post(POST, "/api/learn", data);
    const start = { action: "start" };
    const { id: bookId } = await books({ action: "create", title: "抽词测试" }, 201);
    const first = await addWord(bookId, "lucid", "清晰的", 201);
    await books({ action: "set-enabled", bookId: "sat", enabled: false });
    assert.equal((await learn(start)).card, null);

    await books({ action: "set-enabled", bookId, enabled: true });
    const { card, total } = await learn(start);
    assert.equal(total, 1);
    assert.equal(card.wordId, first.id);
    const question = { questionId: card.questionId, submissionId: card.submissionId };
    await learn({ ...question, action: "reveal" });
    const result = await learn({ ...question, action: "self-assess", passed: true });
    assert.equal(result.finished, true);

    const { GET } = await import("../app/api/learned/route.ts");
    const learned = async () => (await GET(new Request("http://localhost/api/learned?bookId=" + bookId))).json();
    const progress = await learned();
    assert.equal(progress.items.length, 1);
    assert.equal(progress.items[0].wordId, first.id);
    await books({ action: "rename", bookId, title: "已改名的抽词测试" });
    assert.deepEqual(await learned(), progress);

    await addWord(bookId, "prudent", "审慎的", 201);
    await books({ action: "set-enabled", bookId, enabled: false });
    await books({ action: "set-enabled", bookId: "sat", enabled: true });
    const next = await learn(start);
    assert.equal(next.total, 2);
    assert.ok(["system-predict", "system-sustain"].includes(next.card.wordId));
  });
});
