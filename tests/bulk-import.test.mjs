import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

function upload(route, action, file, target, confirmationId) {
  const form = new FormData();
  form.set("file", file);
  form.set("action", action);
  for (const [key, value] of Object.entries(target)) form.set(key, value);
  if (confirmationId) form.set("confirmationId", confirmationId);
  return route(new Request("http://localhost/api/import", { method: "POST", body: form }));
}

async function body(response, status = 200) {
  const data = await response.json();
  assert.equal(response.status, status, JSON.stringify(data).slice(0, 300));
  return data;
}

test("批量导入", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "vocab-import-"));
  const dbFile = join(dir, "test.db");
  process.env.DATABASE_URL = "file:" + dbFile.replaceAll("\\", "/");
  let db;
  t.after(async () => {
    await db?.$disconnect();
    await rm(dbFile, { force: true });
    await rmdir(dir);
  });
  execFileSync(process.execPath, ["scripts/migrate.mjs"]);
  execFileSync(process.execPath, ["--import", "tsx", "prisma/seed.ts"]);
  ({ db } = await import("../lib/db.ts"));
  const { POST: route } = await import("../app/api/import/route.ts");
  const preview = async (file, target, status) => body(await upload(route, "preview", file, target), status);
  const confirm = async (file, target, id, status) => body(await upload(route, "confirm", file, target, id), status);

  await t.test("CSV 预览解析引号、多行释义、重复项与物理行号", async () => {
    const file = new File(['\ufeffword,meaning\r\npredict,"预测, 预判"\r\n  PREDICT ,"预测, 预判"\r\nnovel,"新颖，\"\"不同\"\"\r\n第二行"\r\nbroken\r\n'], "words.csv");
    const result = await preview(file, { title: "导入词书" });
    assert.deepEqual(result.rows.map(({ line, status }) => [line, status]), [
      [2, "ready"], [3, "duplicate"], [4, "ready"], [6, "invalid"],
    ]);
    assert.equal(result.rows[0].sameSpelling, true);
    assert.equal(result.rows[0].meaning, "预测, 预判");
    assert.equal(result.rows[2].meaning, '新颖，"不同"\r\n第二行');
    assert.equal(typeof result.confirmationId, "string");
  });

  await t.test("校验 UTF-8、模板表头、1 MiB 和 1,000 条数据", async () => {
    const target = { title: "界限测试" };
    const lines = Array.from({ length: 1_000 }, (_, index) => `word${index}\t释义`).join("\n");
    assert.equal((await preview(new File([lines + "\n"], "data.txt"), target)).counts.ready, 1000);
    await preview(new File([lines + "\nextra\tx"], "data.txt"), target, 413);
    const oneMiB = "a\t" + "x".repeat(1024 * 1024 - 2);
    assert.equal((await preview(new File([oneMiB], "data.txt"), target)).counts.ready, 1);
    await preview(new File([oneMiB + "x"], "data.txt"), target, 413);
    await preview(new File([new Uint8Array([0xff])], "data.txt"), target, 400);
    await preview(new File(["word,wrong\na,b"], "data.csv"), target, 400);
  });

  await t.test("未闭合的 CSV 引号不吞掉后续有效行或绕过行数限制", async () => {
    const target = { title: "恢复测试" };
    const bad = 'word,meaning\nbad,"未闭合\n';
    const file = new File([bad, "good,有效\nnext,另一条"], "rows.csv");
    const result = await preview(file, target);
    assert.deepEqual(result.rows.map(({ line, status }) => [line, status]), [
      [2, "invalid"], [3, "ready"], [4, "ready"],
    ]);
    const lines = Array.from({ length: 1000 }, (_, i) => `word${i},valid`).join("\n");
    await preview(new File([bad, lines], "rows.csv"), target, 413);
    assert.equal((await confirm(file, target, result.confirmationId)).counts.imported, 2);
  });

  await t.test("TXT 确认必须使用同一文件和词书，并按确认时的数据部分保存", async () => {
    const { GET, POST: books } = await import("../app/api/books/route.ts");
    const target = { bookId: "demo-custom" };
    const file = new File(["lucid\t清晰\n  LUCID \t清晰\nlucid\t明晰\n坏行\na\t\n"], "data.txt");
    const original = await preview(file, target);
    assert.deepEqual(original.counts, { ready: 2, imported: 0, duplicate: 1, invalid: 2 });
    await body(await books(new Request("http://localhost", {
      method: "POST", body: JSON.stringify({ action: "add-word", bookId: target.bookId, spelling: "lucid", meaning: "清晰" }),
    })), 201);
    await confirm(new File(["lucid\t更改"], "data.txt"), target, original.confirmationId, 409);
    await confirm(file, { title: "不同词书" }, original.confirmationId, 409);
    const result = await confirm(file, target, original.confirmationId);
    assert.equal(result.bookId, target.bookId);
    assert.deepEqual(result.counts, { ready: 0, imported: 1, duplicate: 2, invalid: 2 });
    assert.deepEqual(result.rows.map(({ line, status }) => [line, status]), [
      [1, "duplicate"], [2, "duplicate"], [3, "imported"], [4, "invalid"], [5, "invalid"],
    ]);
    const book = await body(await GET(new Request("http://localhost/api/books?id=demo-custom")));
    assert.deepEqual(book.members.filter(({ word }) => word.spelling === "lucid").map(({ word }) => word.meaning).sort(), ["明晰", "清晰"]);
    const retry = await preview(file, target);
    assert.equal((await confirm(file, target, retry.confirmationId)).counts.duplicate, 3);
  });

  await t.test("并发确认和丢失响应重试只建一本书，新预览可以再创建一本", async () => {
    const file = new File(["lucid\t清晰"], "single.txt");
    const target = { title: "同一确认只建一本" };
    const { confirmationId } = await preview(file, target);
    const [first, second] = await Promise.all([confirm(file, target, confirmationId), confirm(file, target, confirmationId)]);
    assert.deepEqual(second, first);
    assert.equal(first.counts.imported, 1);
    const lostTarget = { title: "确认后丢失响应" };
    const lost = await preview(file, lostTarget);
    const saved = await upload(route, "confirm", file, lostTarget, lost.confirmationId);
    assert.equal(saved.status, 200);
    await saved.body.cancel();
    const recovered = await confirm(file, lostTarget, lost.confirmationId);
    assert.equal(recovered.counts.imported, 1);
    assert.deepEqual(await confirm(file, lostTarget, lost.confirmationId), recovered);
    const { listDemoBooks } = await import("../lib/books.ts");
    const countBooks = async (title) => (await listDemoBooks()).filter((book) => book.title === title).length;
    assert.equal(await countBooks(lostTarget.title), 1);
    assert.equal(await countBooks(target.title), 1);
    const fresh = await preview(file, target);
    assert.notEqual((await confirm(file, target, fresh.confirmationId)).bookId, first.bookId);
    assert.equal(await countBooks(target.title), 2);
    const invalid = new File(["no-tab\n\t"], "invalid.txt");
    const invalidPreview = await preview(invalid, { title: "全无有效行" });
    const report = await confirm(invalid, { title: "全无有效行" }, invalidPreview.confirmationId);
    assert.equal(report.bookId, null);
    assert.equal(report.counts.invalid, 2);
    assert.equal(await countBooks("全无有效行"), 0);

    const { POST: books } = await import("../app/api/books/route.ts");
    for (const [bookId, enabled] of [["sat", false], [first.bookId, true]]) {
      await body(await books(new Request("http://localhost", {
        method: "POST", body: JSON.stringify({ action: "set-enabled", bookId, enabled }),
      })));
    }
    const { POST: learn } = await import("../app/api/learn/route.ts");
    const study = async (payload) => body(await learn(new Request("http://localhost", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload),
    })));
    const { card } = await study({ action: "start" });
    assert.equal(card.mode, "self-assessment");
    assert.equal(card.spelling, "lucid");
    const ref = { questionId: card.questionId, submissionId: card.submissionId };
    await study({ ...ref, action: "reveal" });
    await study({ ...ref, action: "self-assess", passed: true });
    const { GET: learned } = await import("../app/api/learned/route.ts");
    const { items } = await body(await learned(new Request("http://localhost/api/learned?bookId=" + first.bookId)));
    assert.deepEqual(items.map(({ wordId }) => wordId), [card.wordId]);
  });
});
