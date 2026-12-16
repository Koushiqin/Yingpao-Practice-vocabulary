import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("configured teacher assessments through the study routes", async t => {
  const workspace = await mkdtemp(join(tmpdir(), "teacher-assessments-"));
  process.env.DATABASE_URL = "file:" + join(workspace, "study.db").replaceAll("\\", "/");
  process.env.VOCAB_IDENTITY_MODE = "host";
  let db;
  t.after(async () => {
    await db?.$disconnect();
    await rm(workspace, { force: true, recursive: true });
  });
  execFileSync(process.execPath, ["scripts/migrate.mjs"]);
  ({ db } = await import("../lib/db.ts"));
  const { POST: publishRoute } = await import("../app/api/host/teacher-tasks/route.ts");
  const { POST: rounds } = await import("../app/api/learn/rounds/route.ts");
  const { POST: legacy } = await import("../app/api/learn/route.ts");
  const { withHostTeacherTaskAuthorizer } = await import("../lib/host-teacher-tasks.ts");
  const { requireStudent, withHostStudentResolver } = await import("../lib/student-identity.ts");
  const { listStudentTeacherTasks } = await import("../lib/teacher-tasks.ts");
  const now = new Date("2026-12-15T01:00:00Z");
  t.mock.timers.enable({ apis: ["Date"], now });
  const words = Array.from({ length: 5 }, (_, i) => ({ id: "word-" + i, spelling: "word-" + i, meaning: "meaning-" + i }));
  await db.word.createMany({ data: words });
  await db.book.create({ data: {
    id: "test-book", kind: "SYSTEM", title: "Test book",
    members: { createMany: { data: words.map(({ id: wordId }) => ({ wordId })) } },
    teacherVersions: { create: { version: "v1", bookTitle: "Test book",
      words: { createMany: { data: words.map(({ id: wordId }, i) => ({ wordId, position: i + 1 })) } },
    } },
  } });

  async function post(route, body, status = 200) {
    const response = await route(new Request("http://localhost", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    }));
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    return result;
  }
  const as = (id, work) => withHostStudentResolver(async () => ({ hostStudentId: id }), work);
  const publish = (id, method, taskId = id) => withHostTeacherTaskAuthorizer(async () => true, () =>
    post(publishRoute, { taskId, studentIds: [id], assessmentMethods: method === undefined ? undefined : [method],
      bookId: "test-book", version: "v1", startPosition: 1, wordCount: 1, plannedDays: 1,
      startDay: "2026-12-15", publishedAt: "2026-12-14T12:00:00Z" }));
  const round = (id, body = { action: "resume" }, status) => as(id, () => post(rounds, body, status));
  const startTest = (id, { sessionId, round: number, revision }) =>
    round(id, { action: "start-test", sessionId, round: number, revision });
  const tasks = id => as(id, async () => listStudentTeacherTasks((await requireStudent()).userId, now));

  await t.test("choice and self-assessment are honored and complete the task", async () => {
    for (const method of ["self-assessment", "choice"]) {
      await publish(method, method);
      const test = await startTest(method, await round(method));
      const { questionId, submissionId } = test.card;
      const ref = { questionId, submissionId };
      assert.equal(test.card.mode, method);
      assert.equal((await round(method)).card.questionId, questionId);
      if (method === "self-assessment") {
        assert.equal(test.card.meaning, undefined);
        assert.equal((await round(method, { action: "reveal", ...ref })).card.meaning, "meaning-0");
        assert.equal((await tasks(method))[0].passedCount, 0);
        assert.equal((await round(method, { action: "self-assess", passed: true, ...ref })).phase, "complete");
      } else {
        assert.ok(test.card.options.includes("meaning-0"));
        assert.equal((await round(method, { action: "answer", answer: "meaning-0", ...ref })).phase, "complete");
      }
      assert.equal((await tasks(method))[0].passedCount, 1);
    }
  });

  await t.test("legacy start and rounds resume share one configured group", async () => {
    await publish("race", "choice");
    const [redirect, state] = await Promise.all([
      as("race", () => post(legacy, { action: "start" }, 409)),
      round("race"),
    ]);
    assert.equal(redirect.code, "rounds-required");
    assert.equal(state.phase, "study");
    assert.equal((await round("race")).sessionId, state.sessionId);
  });

  await t.test("overlapping configurations do not open a partial group", async () => {
    await publish("mixed", "choice");
    await publish("mixed", "self-assessment", "mixed-other");
    await round("mixed", { action: "resume" }, 409);
    assert.ok((await tasks("mixed")).every(task => task.todayBatch === null && task.passedCount === 0));
    const { userId } = await as("mixed", requireStudent);
    assert.equal(await db.studySession.count({ where: { userId } }), 0);
    assert.equal(await db.wordProgress.count({ where: { userId } }), 0);
  });
});
