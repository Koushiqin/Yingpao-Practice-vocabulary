import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("Excel 确认后的共享词条只学习一次，新词和到期复习保留解析快照", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "vocab-xlsx-study-"));
  process.env.DATABASE_URL = "file:" + join(directory, "test.db").replaceAll("\\", "/");
  process.env.VOCAB_LEARNING_TIME_ZONE = "Asia/Shanghai";
  const { db } = await import("../lib/db.ts");
  t.after(async () => {
    await db.$disconnect();
    await rm(directory, { recursive: true, force: true });
  });
  execFileSync(process.execPath, ["scripts/migrate.mjs"]);
  execFileSync(process.execPath, ["--import", "tsx", "prisma/seed.ts"]);
  await db.wordProgress.updateMany({ data: { dueOn: null } });
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2027-04-01T03:00:00Z") });

  const books = await import("../app/api/books/route.ts");
  const learn = await import("../app/api/learn/route.ts");
  const learned = await import("../app/api/learned/route.ts");
  const review = await import("../app/api/review/route.ts");
  const upload = await import("../app/api/import/xlsx/route.ts");
  const confirm = await import("../app/api/import/xlsx/confirm/route.ts");

  async function request(handler, path, body) {
    const response = await handler(new Request("http://localhost" + path, body === undefined ? undefined : {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    }));
    assert.equal(response.status, 200, await response.clone().text());
    return response.json();
  }
  const template = await readFile(new URL("../public/templates/wordbook.xlsx", import.meta.url));
  const preview = await upload.POST(new Request("http://localhost/api/import/xlsx", {
    method: "POST", headers: { "x-file-name": "study.xlsx" }, body: template,
  }));
  assert.equal(preview.status, 200, await preview.clone().text());
  const draft = await preview.json();
  const explanation = {
    meaningZh: "问候",
    meaningEn: "a greeting",
    examples: [{ sentence: "Say hello.", translation: "打个招呼。" }, { sentence: "Hello again.", translation: "又见面了。" }],
  };
  for (const unit of draft.units) {
    for (const row of unit.rows) Object.assign(row, explanation);
  }
  const { bookId } = await request(confirm.POST, "/api/import/xlsx/confirm", draft);
  const detail = await request(books.GET, "/api/books?id=" + bookId + "&view=units");
  const [member] = detail.members;
  const wordId = member.word.id;
  assert.equal(member.word.spelling, "hello");
  assert.equal(detail.members.length, 1);
  assert.deepEqual(detail.units.map(unit => unit.members.map(({ word }) => word.id)), [[wordId], [wordId], [wordId]]);

  const toggle = (bookId, enabled) => request(books.POST, "/api/books", { action: "set-enabled", bookId, enabled });
  const study = (route, body) => request(route.POST, route === learn ? "/api/learn" : "/api/review", body);
  await toggle("sat", false);
  assert.equal((await study(learn, { action: "start" })).card, null);
  await toggle(bookId, true);

  async function completeChoice(route) {
    const { card, total } = await study(route, { action: "start" });
    assert.equal(total, 1);
    assert.equal(card.wordId, wordId);
    assert.equal(card.mode, "choice");
    assert.equal(card.meaning, explanation.meaningZh);
    assert.ok(card.options.includes(explanation.meaningZh));
    assert.equal(card.explanation, undefined);
    const answer = { action: "answer", questionId: card.questionId, submissionId: card.submissionId, answer: explanation.meaningZh };
    const result = await study(route, answer);
    assert.equal(result.correct, true);
    assert.deepEqual(result.explanation, explanation);
    assert.deepEqual(await study(route, answer), result);
    assert.equal((await study(route, { action: "start" })).card, null);
    return result;
  }

  const first = await completeChoice(learn);
  assert.equal(first.dueOn, "2027-04-02");
  t.mock.timers.setTime(Date.parse(first.dueOn + "T03:00:00Z"));
  const next = await completeChoice(review);
  assert.ok(next.dueOn > first.dueOn);
  const { items } = await request(learned.GET, "/api/learned?bookId=" + bookId);
  assert.deepEqual(items.map(({ wordId, firstLearnedAt }) => ({ wordId, firstLearnedAt })), [
    { wordId, firstLearnedAt: first.firstLearnedAt },
  ]);
});
