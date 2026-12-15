import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import { mkdtemp, rm, rmdir } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

test("到期复习沿用新词进度，并按实际通过日期推进五档", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "vocab-review-"));
  const file = join(dir, "review.db");
  process.env.DATABASE_URL = "file:" + file.replaceAll("\\", "/");
  process.env.VOCAB_LEARNING_TIME_ZONE = "Asia/Shanghai";
  let db;
  t.after(async () => {
    await db?.$disconnect();
    await rm(file, { force: true });
    await rmdir(dir);
  });
  execFileSync(process.execPath, ["scripts/migrate.mjs"]);
  execFileSync(process.execPath, ["--import", "tsx", "prisma/seed.ts"]);
  ({ db } = await import("../lib/db.ts"));
  const { default: HomePage } = await import("../app/page.tsx");
  const { POST: learn } = await import("../app/api/learn/route.ts");
  const { POST: review, GET: reviewPending } = await import("../app/api/review/route.ts");
  const start = { action: "start" };
  const answer = (card, value = card.meaning) => ({
    action: "answer", questionId: card.questionId, submissionId: card.submissionId, answer: value,
  });

  async function request(route, data, expectedStatus = 200) {
    const response = await route(new Request("http://localhost", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(data),
    }));
    const result = await response.json();
    assert.equal(response.status, expectedStatus, JSON.stringify(result));
    return result;
  }

  async function pendingReview() {
    assert.equal(typeof reviewPending, "function", "GET /api/review 提供只读统计");
    const response = await reviewPending(new Request("http://localhost/api/review"));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    return response.json();
  }

  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-01T03:00:00Z") });
  const clock = (instant) => t.mock.timers.setTime(Date.parse(instant));
  // Keep the seeded new-word pool intact but move the two demo reviews out of range.
  await db.wordProgress.updateMany({ data: { dueOn: "2099-01-01" } });
  const { card: learned } = await request(learn, start);
  const first = await request(learn, answer(learned));
  assert.equal(first.dueOn, "2026-12-02");

  for (const [day, next] of [
    ["2026-12-03", "2026-12-05"],
    ["2026-12-05", "2026-12-09"],
    ["2026-12-09", "2026-12-16"],
    ["2026-12-16", "2026-12-31"],
    ["2026-12-31", null],
  ]) {
    clock(day + "T03:00:00Z");
    const [group, otherTab] = await Promise.all([request(review, start), request(review, start)]);
    assert.deepEqual(group, otherTab);
    assert.equal(group.total, 1);
    assert.equal(group.card.wordId, learned.wordId);
    const submission = answer(group.card);
    const [passed, duplicate] = await Promise.all([request(review, submission), request(review, submission)]);
    assert.deepEqual(duplicate, passed);
    assert.equal(passed.correct, true);
    assert.equal(passed.finished, true);
    assert.equal(passed.dueOn, next);
    await request(learn, submission, 409);
  }
  clock("2027-01-01T03:00:00Z");
  assert.equal((await request(review, start)).card, null);

  await t.test("答错保留原到期日，跨上海午夜通过后从次日重排", async () => {
    const firstLearnedAt = new Date("2026-12-11T03:00:00Z");
    await db.wordProgress.updateMany({
      where: { wordId: "system-evidence" },
      data: { firstLearnedAt, dueOn: "2026-12-31", stage: 3 },
    });
    clock("2027-01-01T15:59:00Z");
    const { card } = await request(review, start);
    const wrong = answer(card, card.options.find((option) => option !== card.meaning));
    const missed = await request(review, wrong);
    assert.equal(missed.correct, false);
    assert.equal(missed.dueOn, "2026-12-31");
    assert.match(renderToStaticMarkup(await HomePage()), /待复习 <strong>1<\/strong>/);

    clock("2027-01-01T16:01:00Z");
    const { card: retry } = await request(review, start);
    assert.equal(retry.wordId, card.wordId);
    assert.notEqual(retry.submissionId, card.submissionId);
    const missedAgain = await request(review, answer(retry, retry.options.find((option) => option !== retry.meaning)));
    assert.equal(missedAgain.dueOn, "2026-12-31");
    // Even with a future due date, a word awaiting a retest is still pending.
    await db.wordProgress.updateMany({ where: { wordId: card.wordId }, data: { dueOn: "2099-01-01" } });
    assert.deepEqual(await pendingReview(), { pending: 1 });
    const { card: lastTry } = await request(review, start);
    const passed = await request(review, answer(lastTry));
    assert.equal(passed.correct, true);
    assert.equal(passed.firstLearnedAt, firstLearnedAt.toISOString());
    assert.equal(passed.dueOn, "2027-01-03");
    assert.match(renderToStaticMarkup(await HomePage()), /待复习 <strong>0<\/strong>/);
    assert.deepEqual(await request(review, wrong), missed);
    assert.equal((await request(review, start)).card, null);
  });

  await t.test("首页固定先展示学新词再展示到期复习，清空后按当日结果展示空状态", async () => {
    assert.equal((await request(review, start)).reviewComplete, true);
    assert.match(renderToStaticMarkup(await HomePage()), /今日复习计划已完成/);
    clock("2027-01-03T03:00:00Z");
    const home = renderToStaticMarkup(await HomePage());
    assert.match(home.replace(/<(?!\/?p\b)[^>]+>/g, ""),
      /<p[^>]*>今日已学 [^<]+<\/p><p[^>]*>今日已复习 0 个词 · 待复习 1 个词<\/p>/);
    assert.doesNotMatch(home, /今日复习计划已完成|暂无待复习词/);
    assert.match(home, /href="\/review"[^>]*>[^<]*到期复习/);
    assert.match(home, /href="\/learn"[^>]*>[^<]*学新词/);
    assert.ok(home.indexOf('href="/learn"') < home.indexOf('href="/review"'));
    clock("2027-01-03T15:59:00Z");
    const { card } = await request(review, start);
    const submission = answer(card);
    assert.equal((await request(review, submission)).dueOn, "2027-01-05");
    await request(review, submission);
    // A homepage request can capture its clock just before the last review commits.
    clock("2027-01-03T15:58:00Z");
    const completedHome = renderToStaticMarkup(await HomePage());
    assert.match(completedHome, /今日已复习 <strong>1<\/strong>/);
    assert.match(completedHome, /今日复习计划已完成/);
    assert.doesNotMatch(completedHome, /暂无待复习词/);
    clock("2027-01-03T16:01:00Z");
    assert.equal((await request(review, start)).reviewComplete, false);
    const emptyHome = renderToStaticMarkup(await HomePage());
    assert.match(emptyHome, /暂无待复习词/);
    assert.doesNotMatch(emptyHome, /今日复习计划已完成/);
    assert.match(emptyHome, /href="\/learn"/);
  });
  clock("2027-01-02T03:00:00Z");

  await t.test("逾期词优先，同日超额词随机抽取，共享词只出现一次", async (t) => {
    const { demoUserId } = await import("../lib/demo-account.ts");
    const ids = Array.from({ length: 31 }, (_, index) => "tie-" + String(index).padStart(2, "0"));
    await db.word.createMany({
      data: ids.map((id) => ({ id, spelling: id, meaning: "释义 " + id })),
    });
    await db.bookWord.createMany({ data: ["sat", "ielts"].map((bookId) => ({ wordId: ids[1], bookId })) });
    await db.wordProgress.createMany({
      data: ids.map((wordId) => ({
        userId: demoUserId, wordId, dueOn: "2027-01-02", firstLearnedAt: new Date("2026-12-31T03:00:00Z"),
      })),
    });
    await db.wordProgress.updateMany({
      where: { wordId: "system-contrast" },
      data: { dueOn: "2026-12-30" },
    });
    assert.match(renderToStaticMarkup(await HomePage()), /待复习 <strong>32<\/strong>/);
    assert.deepEqual(await pendingReview(), { pending: 32 });
    assert.deepEqual(await pendingReview(), { pending: 32 });
    const random = t.mock.method(crypto, "randomInt", () => 0);
    syncBuiltinESMExports();
    t.after(() => {
      random.mock.restore();
      syncBuiltinESMExports();
    });

    let group = await request(review, start);
    assert.equal(group.total, 30);
    assert.equal(group.card.wordId, "system-contrast");
    const selected = [];
    for (let index = 0; index < 30; index++) {
      const { card } = group;
      selected.push(card.wordId);
      if (card.mode === "self-assessment") {
        const identity = { questionId: card.questionId, submissionId: card.submissionId };
        assert.equal((await request(review, { action: "reveal", ...identity })).meaning, "释义 " + card.wordId);
        await request(review, { action: "self-assess", ...identity, passed: true });
      } else {
        await request(review, answer(card));
      }
      if (index < 29) group = await request(review, start);
    }
    assert.deepEqual(selected.slice(1).sort(), ids.slice(1, 30));
    assert.deepEqual(await pendingReview(), { pending: 2 });
    assert.equal((await request(review, start)).total, 2);
  });
});
