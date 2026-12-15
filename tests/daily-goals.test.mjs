import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

test("每日目标和连续天数按实际通过的上海学习日计算", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "vocab-daily-goals-"));
  process.env.DATABASE_URL = "file:" + join(dir, "daily.db").replaceAll("\\", "/");
  process.env.VOCAB_LEARNING_TIME_ZONE = "Asia/Shanghai";
  const { db } = await import("../lib/db.ts");
  t.after(async () => {
    await db.$disconnect();
    await rm(dir, { recursive: true });
  });
  execFileSync(process.execPath, ["scripts/migrate.mjs"]);
  execFileSync(process.execPath, ["--import", "tsx", "prisma/seed.ts"]);
  await db.wordProgress.deleteMany();

  const { POST: books } = await import("../app/api/books/route.ts");
  const { POST: learn } = await import("../app/api/learn/route.ts");
  const { POST: review } = await import("../app/api/review/route.ts");
  const { GET: readCapacities, POST: settings } = await import("../app/api/sessions/route.ts");
  const { default: HomePage } = await import("../app/page.tsx");
  const { default: SettingsPage } = await import("../app/settings/page.tsx");

  async function post(handler, body, status = 200) {
    const res = await handler(new Request("http://localhost/", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }));
    const result = await res.json();
    assert.equal(res.status, status, JSON.stringify(result));
    return result;
  }
  const start = (handler) => post(handler, { action: "start" });
  const changeGoal = (goal, status) => post(settings, { action: "daily-goal", goal }, status);
  const home = async () => renderToStaticMarkup(await HomePage());
  const settingsHtml = async () => renderToStaticMarkup(await SettingsPage());
  const setTime = (value) => t.mock.timers.setTime(Date.parse(value));
  const ref = ({ questionId, submissionId }) => ({ questionId, submissionId });
  const reveal = (handler, card) => post(handler, { action: "reveal", ...ref(card) });
  const selfAssess = (card, passed) => ({ action: "self-assess", ...ref(card), passed });
  const stats = async (learned, reviewed, pending, streak) => {
    const html = await home();
    for (const [label, count] of [["今日已学", learned], ["今日已复习", reviewed], ["待复习", pending], ["连续学习", streak]]) {
      assert.ok(html.includes(label + " <strong>" + count + "</strong>"), label + " " + count);
    }
    return html;
  };

  t.mock.timers.enable({ apis: ["Date"], now: new Date("2027-02-01T15:58:00Z") });
  assert.match(await home(), /href="\/settings"[^>]*>设置每日新词目标<\/a>/);
  assert.deepEqual(await changeGoal(2), { goal: 2 });
  for (const invalid of [0, -1, 1.5, "2", 2_147_483_648]) await changeGoal(invalid, 400);
  assert.match(await settingsHtml(), /name="dailyGoal"[^>]+value="2"/);
  await post(settings, { action: "capacity", kind: "LEARN", capacity: 7 });
  assert.deepEqual(await (await readCapacities()).json(), { learnCapacity: 7, reviewCapacity: 30 });
  assert.match(await settingsHtml(), /name="dailyGoal"[^>]+value="2"/);

  await post(books, { action: "set-enabled", bookId: "sat", enabled: false });
  const { id: bookId } = await post(books, { action: "create", title: "每日目标测试" }, 201);
  await post(books, { action: "add-word", bookId, spelling: "streakword", meaning: "测试释义" }, 201);
  await post(books, { action: "set-enabled", bookId, enabled: true });
  const first = (await start(learn)).card;
  await reveal(learn, first);
  await stats(0, 0, 0, 0);
  await post(learn, selfAssess(first, false));
  await stats(0, 0, 0, 0);
  const next = (await start(learn)).card;
  await reveal(learn, next);
  const firstPass = selfAssess(next, true);
  const result = await post(learn, firstPass);
  assert.deepEqual(await post(learn, firstPass), result);
  const workingTowardGoal = await stats(1, 0, 0, 1);
  assert.match(workingTowardGoal.replace(/<(?!\/?p\b)[^>]+>/g, ""),
    /<p[^>]*>今日已学 1 个词 · 每日新词目标 1 \/ 2 个词<\/p>/);
  assert.doesNotMatch(await home(), /今日新词目标已完成/);
  assert.deepEqual(await changeGoal(1), { goal: 1 });
  assert.match(await stats(1, 0, 0, 1), /今日新词目标已完成/);
  assert.deepEqual(await (await readCapacities()).json(), { learnCapacity: 7, reviewCapacity: 30 });

  setTime("2027-02-01T16:01:00Z");
  await stats(0, 0, 1, 1);
  const due = (await start(review)).card;
  await reveal(review, due);
  await post(review, selfAssess(due, false));
  await stats(0, 0, 1, 1);
  const retry = (await start(review)).card;
  await reveal(review, retry);
  const reviewPass = selfAssess(retry, true);
  const reviewed = await post(review, reviewPass);
  assert.deepEqual(await post(review, reviewPass), reviewed);
  assert.doesNotMatch(await stats(0, 1, 0, 2), /今日新词目标已完成/);

  setTime("2027-02-02T16:01:00Z");
  assert.deepEqual(await post(review, reviewPass), reviewed);
  await stats(0, 0, 1, 2);
  const nextDue = (await start(review)).card;
  await reveal(review, nextDue);
  await post(review, selfAssess(nextDue, false));
  await stats(0, 0, 1, 2);
  setTime("2027-02-03T16:01:00Z");
  await stats(0, 0, 1, 0);
  assert.match(await settingsHtml(), /name="dailyGoal"[^>]+value="1"/);
});
