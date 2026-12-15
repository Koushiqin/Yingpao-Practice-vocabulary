import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

test("教师任务按上海学习日独立生成和结算批次", async t => {
  const directory = await mkdtemp(join(tmpdir(), "teacher-batches-"));
  process.env.DATABASE_URL = "file:" + join(directory, "tasks.db").replaceAll("\\", "/");
  process.env.VOCAB_IDENTITY_MODE = "host";
  process.env.VOCAB_LEARNING_TIME_ZONE = "UTC";
  let db;
  t.after(async () => {
    await db?.$disconnect();
    await rm(directory, { recursive: true, force: true });
  });
  execFileSync(process.execPath, ["scripts/migrate.mjs"]);
  ({ db } = await import("../lib/db.ts"));
  const { withHostStudentResolver } = await import("../lib/student-identity.ts");
  const { withHostTeacherTaskAuthorizer } = await import("../lib/host-teacher-tasks.ts");
  const { POST: sync } = await import("../app/api/host/teacher-tasks/route.ts");
  const { POST: learn } = await import("../app/api/learn/route.ts");
  const { POST: settings } = await import("../app/api/sessions/route.ts");
  const { default: TaskPage } = await import("../app/teacher-tasks/page.tsx");

  const catalog = Array.from({ length: 103 }, (_, i) => ({
    id: "w" + (i + 1), spelling: i < 2 ? "shared spelling" : "word " + (i + 1), meaning: "释义 " + (i + 1),
  }));
  await db.word.createMany({ data: catalog });
  await db.book.create({ data: {
    id: "ordered", kind: "SYSTEM", title: "教师词库",
    teacherVersions: { create: { version: "v1", bookTitle: "教师词库", words: {
      createMany: { data: catalog.map(({ id }, i) => ({ wordId: id, position: i + 1 })) },
    } } },
  } });

  async function post(route, payload) {
    const response = await route(new Request("http://localhost", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload),
    }));
    const result = await response.json();
    assert.equal(response.status, 200, JSON.stringify(result));
    return result;
  }
  const as = (hostStudentId, run) => withHostStudentResolver(async () => ({ hostStudentId }), run);
  const publish = (student, taskId, fields = {}) => withHostTeacherTaskAuthorizer(async () => true, () => post(sync, {
    taskId, studentIds: [student], bookId: "ordered", version: "v1", startPosition: 1, wordCount: 10, plannedDays: 1,
    startDay: "2026-12-11", publishedAt: "2026-12-01T00:00:00Z", ...fields,
  }));
  const open = student => as(student, () => post(learn, { action: "start" }));
  const page = student => as(student, async () => renderToStaticMarkup(await TaskPage()));
  const capacity = (student, count) => as(student, () => post(settings, { action: "capacity", kind: "LEARN", capacity: count }));
  const time = (day, hour = "01:00:00") => new Date(day + "T" + hour + "Z").getTime();
  const at = (context, day, hour) => context.mock.timers.setTime(time(day, hour));
  async function answer(student, card) {
    const { questionId, submissionId } = card;
    return as(student, async () => {
      if (!card.options.length) await post(learn, { action: "reveal", questionId, submissionId });
      return post(learn, card.options.length
        ? { questionId, submissionId, action: "answer", answer: card.meaning }
        : { questionId, submissionId, action: "self-assess", passed: true });
    });
  }
  async function finish(student, group) {
    const seen = [];
    let current = group;
    while (current.card) {
      seen.push(current.card.wordId);
      if ((await answer(student, current.card)).finished) break;
      current = await open(student);
    }
    return seen;
  }

  await t.test("并发开组只开一组，重叠三词仅答一次且分别结算", async t => {
    t.mock.timers.enable({ apis: ["Date"], now: time("2026-12-11") });
    const student = "overlap";
    await publish(student, "A", { startPosition: 8, publishedAt: "2026-12-02T00:00:00Z" });
    await publish(student, "B");
    assert.equal((await page(student)).match(/今日计划 10 词，尚未开始/g)?.length, 2);
    const [first, second] = await Promise.all([open(student), open(student)]);
    assert.deepEqual(second, first);
    assert.equal(first.total, 17);
    const seen = await finish(student, first);
    assert.deepEqual(seen, catalog.slice(0, 17).map(word => word.id));
    assert.equal((await page(student)).match(/10 \/ 10 词，剩余 0 词/g)?.length, 2);
  });

  await t.test("上海午夜后续原组，另一任务只能结算下一组的共享词", async t => {
    const student = "carry";
    t.mock.timers.enable({ apis: ["Date"], now: time("2026-12-11", "15:59:00") });
    await publish(student, "carry-A", { wordCount: 12, plannedDays: 2 });
    await publish(student, "carry-B", { startDay: "2026-12-12", startPosition: 3, wordCount: 5 });
    await capacity(student, 2);
    assert.deepEqual(await finish(student, await open(student)), ["w1", "w2"]);
    const active = await open(student);
    at(t, "2026-12-11", "16:01:00");
    assert.match(await page(student), /先续做昨日剩余 4 词/);
    assert.match(await page(student), /今日计划 5 词，尚未开始/);
    const resumed = await open(student);
    assert.equal(resumed.sessionId, active.sessionId);
    assert.deepEqual(resumed.card, active.card);
    assert.equal(resumed.todayLearned, 0);
    assert.deepEqual(await finish(student, active), ["w3", "w4"]);
    assert.match(await page(student), /先续做昨日剩余 2 词/);
    assert.match(await page(student), /今日计划 5 词，尚未开始/);
    assert.deepEqual(await finish(student, await open(student)), ["w5", "w6"]);
    const afterCarry = await page(student);
    assert.match(afterCarry, /6 \/ 6 词，已补完/);
    assert.match(afterCarry, /今日计划 6 词，尚未开始/);
    assert.match(afterCarry, /2 \/ 5 词/);
    assert.deepEqual(await finish(student, await open(student)), ["w7", "w8"]);
    assert.match(await page(student), /3 \/ 5 词/);
    assert.deepEqual(await finish(student, await open(student)), ["w9", "w10"]);
    assert.deepEqual(await finish(student, await open(student)), ["w11", "w12"]);
    assert.deepEqual(await finish(student, await open(student)), ["w3", "w4"]);
    assert.match(await page(student), /5 \/ 5 词，剩余 0 词/);
  });

  await t.test("先按截止日，再按发布时间及任务编号安排组内顺序", async t => {
    const student = "priority";
    t.mock.timers.enable({ apis: ["Date"], now: time("2026-12-11") });
    await publish(student, "priority-Z", { startPosition: 1, wordCount: 2, plannedDays: 2 });
    await publish(student, "priority-B", { startPosition: 2, wordCount: 1, publishedAt: "2026-12-02T00:00:00Z" });
    await publish(student, "priority-A", { startPosition: 3, wordCount: 1, publishedAt: "2026-12-02T00:00:00Z" });
    await publish(student, "priority-C", { startPosition: 4, wordCount: 1 });
    assert.deepEqual(await finish(student, await open(student)), ["w4", "w3", "w2", "w1"]);
  });

  await t.test("103 词按 10 个上海学习日分批，任务页计划与实际开组一致", async t => {
    const student = "on-schedule";
    t.mock.timers.enable({ apis: ["Date"], now: time("2026-12-10", "16:01:00") });
    await publish(student, "on-schedule", { wordCount: 103, plannedDays: 10 });
    const quotas = [11, 11, 11, 10, 10, 10, 10, 10, 10, 10];
    const passed = [];
    for (const [index, quota] of quotas.entries()) {
      at(t, "2026-12-" + (10 + index), "16:01:00");
      assert.match(await page(student), new RegExp(`今日计划 ${quota} 词，尚未开始`));
      const group = await open(student);
      assert.equal(group.total, quota);
      const words = await finish(student, group);
      assert.equal(words.length, quota);
      passed.push(...words);
      assert.match(await page(student), new RegExp(`${quota} / ${quota} 词，已完成`));
      assert.equal((await open(student)).card, null, "当天已完成的批次阻塞再次开组");
    }
    assert.deepEqual(passed, catalog.map(word => word.id));
    assert.match(await page(student), /103 \/ 103 词，剩余 0 词/);
  });

  await t.test("缺席不累加配额，截止后按末日配额补完", async t => {
    const student = "late";
    t.mock.timers.enable({ apis: ["Date"], now: time("2026-12-11") });
    await publish(student, "late", { wordCount: 103, plannedDays: 10 });
    await publish("even", "even", { wordCount: 100, plannedDays: 10 });
    assert.match(await page(student), /datetime="2026-12-20"/i);
    for (let day = 11; day <= 20; day++) {
      at(t, "2026-12-" + day);
      assert.match(await page("even"), /今日计划 10 词，尚未开始/);
      assert.match(await page(student), day < 14
        ? /今日计划 11 词，尚未开始/ : /今日计划 10 词，尚未开始/);
      if (day < 13) {
        assert.doesNotMatch(await page(student), /今日批次<\/dt><dd>\d+ \/ \d+ 词/);
        continue;
      }
      const group = await open(student);
      assert.equal(group.total, day === 13 ? 11 : 10);
      if (day === 13) assert.equal(group.card.wordId, "w1");
      await finish(student, group);
    }
    assert.match(await page(student), /81 \/ 103 词，剩余 22 词/);
    for (const [day, count] of [[21, 10], [22, 10], [23, 2]]) {
      at(t, "2026-12-" + day);
      const view = await page(student);
      assert.match(view, /datetime="2026-12-20"/i);
      assert.match(view, /继续补学/);
      if (day === 22) assert.match(view, /剩余 12 词/);
      const group = await open(student);
      assert.equal(group.total, count);
      await finish(student, group);
    }
    const completed = await page(student);
    assert.match(completed, /103 \/ 103 词，剩余 0 词/);
    assert.match(completed, /datetime="2026-12-20"/i);
    assert.equal((await open(student)).card, null);
  });
});
