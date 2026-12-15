import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

function post(route, body, headers = {}) {
  return route(new Request("http://localhost/api/learn/rounds", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  }));
}

test("教师任务接入使用的学生身份隔离", async t => {
  const workspace = await mkdtemp(join(tmpdir(), "vocab-student-identity-"));
  process.env.DATABASE_URL = "file:" + join(workspace, "identity.db").replaceAll("\\", "/");
  process.env.VOCAB_IDENTITY_MODE = "host";
  execFileSync(process.execPath, ["scripts/migrate.mjs"]);
  execFileSync(process.execPath, ["--import", "tsx", "prisma/seed.ts"]);
  const { db } = await import("../lib/db.ts");
  t.after(async () => {
    await db.$disconnect();
    await rm(workspace, { recursive: true });
  });

  const { POST: rounds } = await import("../app/api/learn/rounds/route.ts");
  const { requireStudent, withHostStudentResolver } = await import("../lib/student-identity.ts");
  const asStudent = (hostStudentId, work) => withHostStudentResolver(async () => ({ hostStudentId }), work);
  const resume = { action: "resume" };

  await t.test("无可信宿主会话及伪造学生 ID 均被拒绝", async () => {
    const anonymous = await post(rounds, resume);
    assert.equal(anonymous.status, 401);
    const forged = await post(rounds, { ...resume, userId: "demo" }, { "x-student-id": "demo" });
    assert.equal(forged.status, 401);
    const oldResolver = await withHostStudentResolver(async () => ({ userId: "local-id" }), () => post(rounds, resume));
    assert.equal(oldResolver.status, 401);
    assert.equal((await asStudent(" ", () => post(rounds, resume))).status, 401);
  });

  await t.test("不同宿主学生续做各自的组，无法提交对方的题", async () => {
    const [alice, sameAlice, bob] = await Promise.all([
      asStudent("host-alice", () => requireStudent()),
      asStudent("host-alice", () => requireStudent()),
      asStudent("host-bob", () => requireStudent()),
    ]);
    assert.equal(alice.userId, sameAlice.userId);
    assert.notEqual(alice.userId, bob.userId);
    assert.notEqual(alice.userId, "demo");

    const book = await db.book.findFirstOrThrow({ where: { kind: "SYSTEM", enabled: { some: { userId: "demo" } } } });
    await db.enabledBook.createMany({ data: [alice, bob].map(({ userId }) => ({ userId, bookId: book.id })) });
    await db.studySettings.createMany({ data: [alice, bob].map(({ userId }) => ({ userId, learnCapacity: 1 })) });

    const open = async (hostId, action = resume) => {
      const response = await asStudent(hostId, () => post(rounds, action));
      assert.equal(response.status, 200);
      return response.json();
    };
    const startAutonomous = { action: "continue-autonomous" };
    const [aliceGroup, bobGroup] = await Promise.all([
      open("host-alice", startAutonomous), open("host-bob", startAutonomous),
    ]);
    assert.equal(aliceGroup.phase, "study");
    assert.equal(bobGroup.phase, "study");
    assert.notEqual(aliceGroup.sessionId, bobGroup.sessionId);
    assert.deepEqual(await open("host-alice"), aliceGroup);
    assert.deepEqual(await open("host-bob"), bobGroup);

    const { sessionId, round, revision } = aliceGroup;
    const start = await asStudent("host-alice", () => post(rounds, { action: "start-test", sessionId, round, revision }));
    assert.equal(start.status, 200);
    const { card } = await start.json();
    const answer = { action: "answer", questionId: card.questionId, submissionId: card.submissionId, answer: aliceGroup.card.meaning };
    const bobSubmittingAliceQuestion = await asStudent("host-bob", () => post(rounds, answer));
    assert.equal(bobSubmittingAliceQuestion.status, 409);
    const aliceSubmitting = await asStudent("host-alice", () => post(rounds, answer));
    assert.equal(aliceSubmitting.status, 200);
    assert.equal((await aliceSubmitting.json()).phase, "complete");
    assert.deepEqual(await open("host-bob"), bobGroup);
  });

  await t.test("已学词、到期复习和学习设置均跟随当前学生", async t => {
    t.mock.timers.enable({ apis: ["Date"], now: new Date("2090-01-01T04:00:00Z") });
    const { GET: learned } = await import("../app/api/learned/route.ts");
    const { GET: reviewPending, POST: review } = await import("../app/api/review/route.ts");
    const { GET: readSettings, POST: updateSettings } = await import("../app/api/sessions/route.ts");
    const data = async responsePromise => {
      const response = await responsePromise;
      assert.equal(response.status, 200);
      return response.json();
    };
    const learnedRequest = new Request("http://localhost/api/learned?userId=demo");
    assert.equal((await learned(learnedRequest)).status, 401);
    const aliceLearned = await data(asStudent("host-alice", () => learned(learnedRequest)));
    const bobLearned = await data(asStudent("host-bob", () => learned(learnedRequest)));
    assert.equal(aliceLearned.items.length, 1);
    assert.deepEqual(bobLearned.items, []);

    const reviewRequest = new Request("http://localhost/api/review");
    assert.equal((await reviewPending(reviewRequest)).status, 401);
    for (const [hostId, pending] of [["host-alice", 1], ["host-bob", 0]]) {
      const response = await asStudent(hostId, () => reviewPending(reviewRequest));
      assert.equal(response.headers.get("cache-control"), "private, no-store");
      assert.deepEqual(await data(response), { pending });
    }

    const aliceReview = await data(asStudent("host-alice", () => post(review, { action: "start" })));
    const bobReview = await data(asStudent("host-bob", () => post(review, { action: "start" })));
    assert.equal(aliceReview.card.wordId, aliceLearned.items[0].wordId);
    assert.equal(bobReview.card, null);
    const aliceAnswer = { action: "answer", questionId: aliceReview.card.questionId,
      submissionId: aliceReview.card.submissionId, answer: aliceReview.card.meaning };
    assert.equal((await asStudent("host-bob", () => post(review, aliceAnswer))).status, 409);
    assert.equal((await data(asStudent("host-alice", () => post(review, aliceAnswer)))).correct, true);

    const capacity = { action: "capacity", kind: "LEARN", capacity: 9, userId: "host-bob" };
    const updated = await data(asStudent("host-alice", () => post(updateSettings, capacity)));
    assert.equal(updated.learnCapacity, 9);
    assert.equal((await data(asStudent("host-bob", () => readSettings()))).learnCapacity, 1);
  });
});
