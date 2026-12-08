import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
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

    await addWord(bookId, "prudent", "审慎的", 201);
    await books({ action: "set-enabled", bookId, enabled: false });
    await books({ action: "set-enabled", bookId: "sat", enabled: true });
    const next = await learn(start);
    assert.equal(next.total, 2);
    assert.ok(["system-predict", "system-sustain"].includes(next.card.wordId));
  });
});
