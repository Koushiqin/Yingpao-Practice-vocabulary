import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

test("宿主学生分别管理自己的词书并可共享系统词书", async t => {
  const directory = await mkdtemp(join(tmpdir(), "vocab-book-isolation-"));
  process.env.DATABASE_URL = "file:" + join(directory, "words.db").replaceAll("\\", "/");
  process.env.VOCAB_IDENTITY_MODE = "host";
  const { db } = await import("../lib/db.ts");
  t.after(async () => {
    await db.$disconnect();
    await rm(directory, { recursive: true, force: true });
  });
  execFileSync(process.execPath, ["scripts/migrate.mjs"]);
  execFileSync(process.execPath, ["--import", "tsx", "prisma/seed.ts"]);

  const { withHostStudentResolver } = await import("../lib/student-identity.ts");
  const books = await import("../app/api/books/route.ts");
  const words = await import("../app/api/words/route.ts");
  const preview = await import("../app/api/import/xlsx/route.ts");
  const confirm = await import("../app/api/import/xlsx/confirm/route.ts");
  const match = await import("../app/api/import/xlsx/match/route.ts");
  const learn = await import("../app/api/learn/route.ts");
  const settings = await import("../app/api/sessions/route.ts");
  const styles = registerHooks({
    load(url, context, next) {
      if (url.endsWith(".module.css")) return { format: "commonjs", source: "module.exports = {}", shortCircuit: true };
      return next(url, context);
    },
  });
  t.after(() => styles.deregister());
  const { default: BooksPage } = await import("../app/books/page.tsx");
  const { default: BookPage } = await import("../app/books/[id]/page.tsx");

  const as = (hostStudentId, work) => withHostStudentResolver(async () => ({ hostStudentId }), work);
  function request(path, method = "GET", body) {
    return new Request("http://localhost" + path, {
      method, ...(body && { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    });
  }
  async function call(student, handler, input, status = 200) {
    const response = await as(student, () => handler(input));
    const data = await response.json();
    assert.equal(response.status, status, JSON.stringify(data));
    return data;
  }
  const action = (student, body, status) => call(student, books.POST, request("/api/books", "POST", body), status);
  const detail = (student, bookId, status) => call(student, books.GET, request("/api/books?id=" + bookId + "&view=units"), status);
  const bookList = student => as(student, async () =>
    renderToStaticMarkup(await BooksPage({ searchParams: Promise.resolve({}) })));
  const page = (student, id) => as(student, () =>
    BookPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) }));
  const setEnabled = (student, bookId, enabled, status) => action(student, { action: "set-enabled", bookId, enabled }, status);

  await t.test("私有词书列表、详情和修改按当前身份隔离", async () => {
    const { id } = await action("alice", { action: "create", title: "甲的私有词书", ownerId: "bob" }, 201);
    const { id: wordId } = await action("alice", { action: "add-word", bookId: id, spelling: "aliceword", meaning: "甲的释义" }, 201);
    assert.match(await bookList("alice"), /甲的私有词书/);
    assert.doesNotMatch(await bookList("bob"), /甲的私有词书|aliceword/);
    assert.ok(await page("alice", id));
    await assert.rejects(page("bob", id), /NEXT_HTTP_ERROR_FALLBACK;404/);
    await detail("bob", id, 404);
    await action("bob", { action: "rename", bookId: id, title: "错误的标题" }, 404);
    await setEnabled("bob", id, true, 404);
    await action("bob", { action: "add-word", bookId: id, spelling: "newword", meaning: "无权加入" }, 404);
    await call("bob", books.DELETE, request("/api/books?id=" + id + "&wordId=" + wordId, "DELETE"), 404);
    await call("bob", books.DELETE, request("/api/books?id=" + id, "DELETE"), 404);
    await call("bob", words.PATCH, request("/api/words", "PATCH", { wordId, meaning: "无权编辑" }), 404);
    await call("bob", words.GET, request("/api/words?q=predict&bookId=" + id), 404);
    await call("bob", words.POST, request("/api/words", "POST", { bookId: id, wordId: "system-predict" }), 404);
    assert.equal((await detail("alice", id)).members[0].word.meaning, "甲的释义");
    await action("alice", { action: "rename", bookId: id, title: "甲的新标题" });
    await call("alice", words.PATCH, request("/api/words", "PATCH", { wordId, meaning: "甲的新释义" }));
    assert.equal((await detail("alice", id)).members[0].word.meaning, "甲的新释义");
    await setEnabled("alice", "sat", true);
    assert.equal((await detail("alice", "sat")).enabled, true);
    assert.equal((await detail("bob", "sat")).enabled, false);
    await setEnabled("alice", "sat", false);
    assert.equal((await books.GET(request("/api/books?id=" + id))).status, 401);
  });

  await t.test("Excel 预览与确认重试归创建人，导入后的词可独立学习", async () => {
    const template = await readFile(new URL("../public/templates/wordbook.xlsx", import.meta.url));
    const upload = () => new Request("http://localhost/api/import/xlsx", {
      method: "POST", headers: { "x-file-name": "book.xlsx" }, body: template,
    });
    const [aliceDraft, bobDraft] = await Promise.all([
      call("alice", preview.POST, upload()), call("bob", preview.POST, upload()),
    ]);
    for (const [draft, title] of [[aliceDraft, "甲的导入词书"], [bobDraft, "乙的导入词书"]]) {
      draft.title = title;
      for (const unit of draft.units) {
        for (const row of unit.rows) Object.assign(row, { meaningZh: title, meaningEn: "", examples: [] });
      }
    }
    const save = (student, draft, status) => call(student, confirm.POST, request("/api/import/xlsx/confirm", "POST", draft), status);
    await save("bob", aliceDraft, 404);
    const aliceBook = await save("alice", aliceDraft);
    await save("bob", aliceDraft, 404);
    assert.deepEqual(await save("alice", aliceDraft), aliceBook);
    const bobBook = await save("bob", bobDraft);
    assert.notEqual(aliceBook.bookId, bobBook.bookId);
    await detail("alice", bobBook.bookId, 404);
    for (const [student, imported, title] of [
      ["alice", aliceBook, "甲的导入词书"], ["bob", bobBook, "乙的导入词书"],
    ]) {
      const { members } = await detail(student, imported.bookId);
      assert.equal(members[0].word.meaning, title);
      const matched = await call(student, match.GET, request("/api/import/xlsx/match?spelling=hello"));
      assert.equal(matched.meaningZh, "");
      await setEnabled(student, imported.bookId, true);
      await call(student, settings.POST, request("/api/sessions", "POST", { action: "daily-goal", goal: 1 }));
      const study = body => call(student, learn.POST, request("/api/learn", "POST", body));
      const { card } = await study({ action: "start" });
      assert.equal(card.wordId, members[0].word.id);
      const ref = { questionId: card.questionId, submissionId: card.submissionId };
      if (card.mode === "self-assessment") {
        await study({ action: "reveal", ...ref });
        assert.equal((await study({ action: "self-assess", passed: true, ...ref })).correct, true);
      } else {
        assert.equal((await study({ action: "answer", answer: title, ...ref })).correct, true);
      }
    }
    assert.equal((await preview.POST(upload())).status, 401);
    assert.equal((await match.GET(request("/api/import/xlsx/match?spelling=hello"))).status, 401);
  });
});
