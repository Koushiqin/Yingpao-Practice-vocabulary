import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

const input = {
  taskId: "assignment-1", bookId: "ordered-system-book", version: "2026-12",
  publishedAt: "2026-12-15T07:30:00+08:00", startDay: "2099-12-15",
  startPosition: 2, wordCount: 100, plannedDays: 10,
  studentIds: ["first-login", "classmate"],
};

function request(body, headers = {}) {
  return new Request("http://localhost/api/host/teacher-tasks", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

test("宿主授权发布和学生首次接收", async t => {
  const workspace = await mkdtemp(join(tmpdir(), "vocab-teacher-publish-"));
  process.env.DATABASE_URL = "file:" + join(workspace, "publish.db").replaceAll("\\", "/");
  process.env.VOCAB_IDENTITY_MODE = "host";
  let db;
  t.after(async () => {
    await db?.$disconnect();
    await rm(workspace, { recursive: true, force: true });
  });
  execFileSync(process.execPath, ["scripts/migrate.mjs"]);
  ({ db } = await import("../lib/db.ts"));
  const { POST } = await import("../app/api/host/teacher-tasks/route.ts");
  const { withHostTeacherTaskAuthorizer } = await import("../lib/host-teacher-tasks.ts");
  const publish = (body = input) => withHostTeacherTaskAuthorizer(async () => true, () => POST(request(body)));

  await t.test("浏览器不能靠伪造老师信息发布", async () => {
    const unauthorized = await POST(request({ ...input, teacherId: "fake" }, { "x-teacher-id": "fake" }));
    assert.equal(unauthorized.status, 401);
  });

  await t.test("严格校验日程和一基词书范围，允许同编号修正未发布任务", async () => {
    const invalidDay = await publish({ ...input, startDay: "2099-02-29" });
    assert.equal(invalidDay.status, 400);
    const tooManyDays = await publish({ ...input, wordCount: 3, plannedDays: 5 });
    assert.equal(tooManyDays.status, 400);
    assert.equal((await publish({ ...input, studentIds: [] })).status, 400);

    const orderedIds = Array.from({ length: 101 }, (_, offset) => "ordered-word-" + (101 - offset));
    await db.book.create({ data: { id: input.bookId, title: "排序词书", kind: "SYSTEM" } });
    await db.word.createMany({ data: orderedIds.map(id => ({ id, spelling: id, meaning: id })) });
    for (const [version, count] of [[input.version, 101], ["one-hundred", 100]]) {
      await db.teacherBookVersion.create({ data: {
        bookId: input.bookId, version, bookTitle: "排序词书",
        words: { createMany: { data: orderedIds.slice(0, count).map((wordId, i) => ({ wordId, position: i + 1 })) } },
      } });
    }

    const { resolveTaskRange } = await import("../lib/teacher-task-range.ts");
    const range = await db.$transaction(tx => resolveTaskRange(tx, input));
    assert.deepEqual(range.wordIds, orderedIds.slice(1, 101));
    const edge = { ...input, taskId: "corrected", version: "one-hundred", startPosition: 95, plannedDays: 5,
      studentIds: ["corrected-student"] };
    const outOfBounds = await publish({ ...edge, wordCount: 10 });
    assert.equal(outOfBounds.status, 400);
    const corrected = await publish({ ...edge, wordCount: 6 });
    assert.equal(corrected.status, 200);
    assert.deepEqual(await corrected.json(), { taskId: "corrected" });

    const configured = { ...edge, wordCount: 6, taskId: "configured" };
    assert.equal((await POST(request({ ...configured, assessmentMethods: ["choice"] }))).status, 401);
    for (const assessmentMethods of [[], null, ["unknown"]]) {
      assert.equal((await publish({ ...configured, assessmentMethods })).status, 400);
    }
    for (const assessmentMethods of [["self-assessment", "choice", "choice"], ["choice", "self-assessment"]]) {
      const response = await publish({ ...configured, assessmentMethods });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { taskId: configured.taskId });
    }
    assert.equal((await publish({ ...configured, assessmentMethods: ["choice"] })).status, 409);
    assert.equal((await publish(configured)).status, 409);
  });

  await t.test("并发发布可重试，首次登录只接收自己的任务", async () => {
    const { requireStudent, withHostStudentResolver } = await import("../lib/student-identity.ts");
    const { listStudentTeacherTasks } = await import("../lib/teacher-tasks.ts");
    const { default: HomePage } = await import("../app/page.tsx");
    const { default: TeacherTasksPage } = await import("../app/teacher-tasks/page.tsx");
    const asStudent = (hostStudentId, work) => withHostStudentResolver(async () => ({ hostStudentId }), work);
    const [first, repeat, initialLogin] = await Promise.all([
      publish(),
      publish({ ...input, studentIds: ["classmate", "first-login", "classmate"],
        publishedAt: "2026-12-14T23:30:00Z" }),
      asStudent("first-login", () => requireStudent()),
    ]);
    assert.equal(first.status, 200);
    assert.equal(repeat.status, 200);
    assert.deepEqual(await first.json(), { taskId: input.taskId });
    assert.deepEqual(await repeat.json(), { taskId: input.taskId });
    assert.deepEqual(await asStudent("first-login", () => requireStudent()), initialLogin);
    assert.notEqual(initialLogin.userId, "first-login");

    const classmate = await asStudent("classmate", () => requireStudent());
    assert.notEqual(initialLogin.userId, classmate.userId);
    const beforeStart = new Date("2099-12-14T15:59:00Z");
    const task = {
      taskId: input.taskId, bookTitle: "排序词书", version: input.version, startDay: input.startDay,
      deadline: "2099-12-24", startPosition: 2, wordCount: 100, hasStarted: false,
      passedCount: 0, remainingCount: 100, overdue: false,
      todayPlanned: 0, todayBatch: null, olderBatches: [],
    };
    assert.deepEqual(await listStudentTeacherTasks(initialLogin.userId, beforeStart), [task]);
    assert.deepEqual(await listStudentTeacherTasks(classmate.userId, beforeStart), [task]);
    assert.deepEqual(await listStudentTeacherTasks(initialLogin.userId, new Date("2099-12-14T16:00:00Z")),
      [{ ...task, hasStarted: true, todayPlanned: 10 }]);

    for (const edit of [
      { studentIds: ["unselected"] }, { version: "one-hundred" },
      { startPosition: 1 }, { wordCount: 99 }, { startDay: "2099-12-16" },
      { plannedDays: 11 }, { publishedAt: "2026-12-15T08:00:00+08:00" },
    ]) {
      assert.equal((await publish({ ...input, ...edit })).status, 409);
    }
    assert.deepEqual(await listStudentTeacherTasks(initialLogin.userId, beforeStart), [task]);

    const readPage = (id, page) => asStudent(id, async () => renderToStaticMarkup(await page()));
    const home = await readPage("first-login", HomePage);
    assert.match(home, /href="\/teacher-tasks">老师任务/);
    const html = await readPage("first-login", TeacherTasksPage);
    for (const part of ["老师任务", "排序词书", input.version, "第 2–101 个词", input.startDay, "2099-12-24", "尚未开始"]) {
      assert.ok(html.includes(part), part);
    }
    const outsider = await readPage("unselected", TeacherTasksPage);
    assert.match(outsider, /暂无老师任务/);
    assert.doesNotMatch(outsider, /排序词书/);

    // The later task has its own identity and leaves the original version visible.
    await db.book.update({ where: { id: input.bookId }, data: { title: "重排后词书" } });
    const appended = await publish({ ...input, taskId: "assignment-2", version: "one-hundred", startPosition: 95, wordCount: 6,
      plannedDays: 3, studentIds: ["first-login"] });
    assert.equal(appended.status, 200);
    const tasks = await listStudentTeacherTasks(initialLogin.userId, beforeStart);
    assert.equal(tasks.length, 2);
    assert.deepEqual(tasks.find(({ taskId }) => taskId === input.taskId), task);
    assert.equal(tasks.find(({ taskId }) => taskId === "assignment-2").wordCount, 6);
    assert.deepEqual(await listStudentTeacherTasks(classmate.userId, beforeStart), [task]);
  });
});
