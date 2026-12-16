import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

for (const legacyRound of [false, true]) {
  test(legacyRound ? "配置迁移保留旧分轮组和复习题" : "部署教师任务迁移后旧学习组、复习题、作答快照及设置仍可使用", async t => {
    const workspace = await mkdtemp(join(tmpdir(), "teacher-task-upgrade-"));
    const database = join(workspace, "upgrade.db");
    process.env.DATABASE_URL = "file:" + database.replaceAll("\\", "/");
    process.env.VOCAB_IDENTITY_MODE = "demo";
    let db;
    t.after(async () => {
      await db?.$disconnect();
      await rm(workspace, { recursive: true, force: true });
    });
    const schema = join(workspace, "schema.prisma");
    const target = join(workspace, "migrations");
    await cp("prisma/schema.prisma", schema);
    await mkdir(target);
    for (const name of await readdir("prisma/migrations")) {
      if (name === "migration_lock.toml" || name < (legacyRound ? "20261215120000" : "20261215090000_host_student_identity")) {
        await cp(join("prisma/migrations", name), join(target, name), { recursive: true });
      }
    }
    const original = new DatabaseSync(database);
    try {
      execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy", "--schema", schema]);
      original.exec(`
        INSERT INTO "User" ("id", "displayName") VALUES ('demo', '旧学生');
        INSERT INTO "StudySettings" ("userId", "learnCapacity", "reviewCapacity", "dailyGoal") VALUES ('demo', 7, 11, 4);
        INSERT INTO "Word" ("id", "spelling", "meaning") VALUES
          ('prior-learn', 'legacy-new', '旧学习释义'), ('prior-review', 'legacy-due', '旧复习释义');
        INSERT INTO "WordProgress" ("userId", "wordId", "firstLearnedAt", "dueOn", "stage")
          VALUES ('demo', 'prior-review', 1700000000000, '2020-01-01', 2);
        INSERT INTO "StudySession" ("id", "userId", "kind", "active") VALUES
          ('existing-learn', 'demo', 'LEARN', 1), ('existing-review', 'demo', 'REVIEW', 1);
        INSERT INTO "StudyItem" ("id", "sessionId", "wordId", "position") VALUES
          ('prior-learn-item', 'existing-learn', 'prior-learn', 0),
          ('prior-review-item', 'existing-review', 'prior-review', 0);
        INSERT INTO "StudyQuestion" ("id", "itemId", "submissionId", "options", "meaning", "meaningVersion") VALUES
          ('prior-learn-q', 'prior-learn-item', 'prior-learn-submit', '["干扰","旧学习释义"]', '旧学习释义', 1),
          ('prior-review-q', 'prior-review-item', 'prior-review-submit', '["干扰","旧复习释义"]', '旧复习释义', 1),
          ('prior-review-wrong', 'prior-review-item', 'prior-review-wrong-submit', '["干扰","旧复习释义"]', '旧复习释义', 1);
        INSERT INTO "StudySubmission"
          ("userId", "id", "questionId", "answer", "answeredAt", "correct", "todayLearned", "completed", "finished")
          VALUES ('demo', 'prior-review-wrong-submit', 'prior-review-wrong', '干扰', 1700000010000, 0, 0, 0, 0);
      `);
      if (legacyRound) original.exec(`
        INSERT INTO "Word" ("id", "spelling", "meaning") VALUES ('prior-self', 'legacy-self', '旧自评释义');
        INSERT INTO "StudyItem" ("id", "sessionId", "wordId", "position")
          VALUES ('prior-self-item', 'existing-learn', 'prior-self', 1);
        INSERT INTO "StudyQuestion" ("id", "itemId", "submissionId", "options", "meaning", "meaningVersion")
          VALUES ('prior-self-q', 'prior-self-item', 'prior-self-submit', '[]', '旧自评释义', 1);
        INSERT INTO "LearnRound" ("sessionId", "phase") VALUES ('existing-learn', 'test');
        INSERT INTO "LearnRoundMember" ("sessionId", "round", "itemId", "position", "visited", "testPosition", "questionId")
          VALUES ('existing-learn', 1, 'prior-learn-item', 0, 1, 0, 'prior-learn-q'),
                 ('existing-learn', 1, 'prior-self-item', 1, 1, 1, 'prior-self-q');
        UPDATE "StudyQuestion" SET "options" = '[]' WHERE "id" = 'prior-review-q';
      `);
    } finally {
      original.close();
    }

    execFileSync(process.execPath, ["scripts/migrate.mjs"]);
    if (legacyRound) {
      const secondDeploy = execFileSync(process.execPath, ["scripts/migrate.mjs"], { encoding: "utf8" });
      assert.match(secondDeploy, /No pending migrations to apply/);
      const migrated = new DatabaseSync(database);
      try {
        assert.deepEqual(migrated.prepare("PRAGMA foreign_key_check").all(), []);
      } finally {
        migrated.close();
      }
    }
    ({ db } = await import("../lib/db.ts"));
    const { POST: rounds } = await import("../app/api/learn/rounds/route.ts");
    const { POST: legacy } = await import("../app/api/learn/route.ts");
    const { POST: review } = await import("../app/api/review/route.ts");
    const { GET: settings } = await import("../app/api/sessions/route.ts");
    const { default: Home } = await import("../app/page.tsx");
    const { renderToStaticMarkup } = await import("react-dom/server");

    const post = async (route, body, status = 200) => {
      const response = await route(new Request("http://localhost", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
      }));
      assert.equal(response.status, status, await response.clone().text());
      return response.json();
    };
    assert.deepEqual(await (await settings()).json(), { learnCapacity: 7, reviewCapacity: 11 });
    assert.match(renderToStaticMarkup(await Home()), /每日新词目标 <strong>0 \/ 4/);
    const state = await post(rounds, { action: "resume" });
    assert.equal(state.sessionId, "existing-learn");
    assert.equal(state.phase, legacyRound ? "test" : "legacy");
    const { card: newCard } = legacyRound ? state : await post(legacy, { action: "resume-legacy", sessionId: "existing-learn" });
    assert.equal(newCard.questionId, "prior-learn-q");
    assert.equal(newCard.submissionId, "prior-learn-submit");
    assert.deepEqual(newCard.options, ["干扰", "旧学习释义"]);
    const { card: dueCard } = await post(review, { action: "start" });
    assert.equal(dueCard.questionId, "prior-review-q");
    const replay = await post(review, {
      action: "answer", questionId: "prior-review-wrong", submissionId: "prior-review-wrong-submit", answer: "干扰",
    });
    assert.equal(replay.correct, false);
    assert.equal(replay.meaning, "旧复习释义");
    assert.equal((await post(review, { action: "start" })).card.questionId, dueCard.questionId);
    const answer = {
      action: "answer", questionId: newCard.questionId, submissionId: newCard.submissionId, answer: "旧学习释义",
    };
    const learned = await post(legacyRound ? rounds : legacy, answer);
    if (legacyRound) {
      assert.equal(newCard.mode, "choice");
      assert.equal(learned.phase, "test");
      const choiceReplay = await post(rounds, answer);
      assert.equal(choiceReplay.phase, "replayed-answer");
      assert.equal(choiceReplay.result.correct, true);
      const selfRef = { questionId: "prior-self-q", submissionId: "prior-self-submit" };
      assert.deepEqual(learned.card, { ...selfRef, wordId: "prior-self", spelling: "legacy-self", mode: "self-assessment" });
      assert.deepEqual((await post(rounds, { action: "resume" })).card, learned.card);
      const selfAnswer = { action: "self-assess", ...selfRef, passed: true };
      await post(rounds, selfAnswer, 409);
      const revealed = await post(rounds, { action: "reveal", ...selfRef });
      assert.deepEqual(revealed.card, { ...learned.card, meaning: "旧自评释义" });
      assert.equal((await post(rounds, selfAnswer)).phase, "complete");
      const selfReplay = await post(rounds, selfAnswer);
      assert.equal(selfReplay.phase, "replayed-answer");
      assert.equal(selfReplay.result.correct, true);
      assert.deepEqual((await post(rounds, selfAnswer)).result, selfReplay.result);
      assert.deepEqual((await post(rounds, answer)).result, choiceReplay.result);
    } else assert.equal(learned.correct, true);
    assert.match(renderToStaticMarkup(await Home()), legacyRound ? /每日新词目标 <strong>2 \/ 4/ : /每日新词目标 <strong>1 \/ 4/);
    const dueRef = { questionId: dueCard.questionId, submissionId: dueCard.submissionId };
    if (legacyRound) await post(review, { action: "reveal", ...dueRef });
    const reviewAnswer = legacyRound ? { ...dueRef, action: "self-assess", passed: true }
      : { ...dueRef, action: "answer", answer: "旧复习释义" };
    const reviewed = await post(review, reviewAnswer);
    assert.equal(reviewed.firstLearnedAt, "2023-11-14T22:13:20.000Z");
    assert.deepEqual(await post(review, reviewAnswer), reviewed);
  });
}

test("stored explicit choice keeps dynamic options after upgrade", async t => {
  const workspace = await mkdtemp(join(tmpdir(), "teacher-choice-upgrade-"));
  const database = join(workspace, "upgrade.db");
  process.env.DATABASE_URL = "file:" + database.replaceAll("\\", "/");
  process.env.VOCAB_IDENTITY_MODE = "host";
  const now = new Date("2026-12-16T01:00:00Z");
  const publishedAt = "2026-12-15T12:00:00Z";
  t.mock.timers.enable({ apis: ["Date"], now });
  let db;
  t.after(async () => {
    await db?.$disconnect();
    await rm(workspace, { recursive: true, force: true });
  });
  const schema = join(workspace, "schema.prisma");
  await cp("prisma/schema.prisma", schema);
  await mkdir(join(workspace, "migrations"));
  for (const name of await readdir("prisma/migrations")) {
    if (name === "migration_lock.toml" || name <= "20261216134000_round_submission_position") {
      await cp(join("prisma/migrations", name), join(workspace, "migrations", name), { recursive: true });
    }
  }
  const original = new DatabaseSync(database);
  try {
    execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy", "--schema", schema]);
    original.exec(`
      INSERT INTO "User" ("id", "displayName", "hostStudentId") VALUES
        ('open-user', '旧组', 'open'), ('fresh-user', '待开组', 'fresh');
      INSERT INTO "Word" ("id", "spelling", "meaningZh", "meaning") VALUES
        ('bank', 'bank', '银行', '银行'), ('river', 'river', '河流', '河流');
      INSERT INTO "Book" ("id", "title", "kind") VALUES ('upgrade-book', '测试词书', 'SYSTEM');
      INSERT INTO "BookWord" VALUES ('upgrade-book', 'bank'), ('upgrade-book', 'river');
      INSERT INTO "TeacherBookVersion" VALUES ('upgrade-book', 'v1', '测试词书'), ('upgrade-book', 'v2', '测试词书');
      INSERT INTO "TeacherBookVersionWord" VALUES ('upgrade-book', 'v1', 1, 'bank'), ('upgrade-book', 'v2', 1, 'bank');
      INSERT INTO "TeacherTask" ("id", "bookId", "version", "startPosition", "wordCount", "startDay",
        "plannedDays", "deadline", "publishedAt", "assessmentMethods") VALUES
        ('old-choice', 'upgrade-book', 'v1', 1, 1, '2026-12-16', 1, '2026-12-16', ${Date.parse(publishedAt)}, '["choice"]'),
        ('old-choice-v2', 'upgrade-book', 'v2', 1, 1, '2026-12-16', 1, '2026-12-16', ${Date.parse(publishedAt)}, '["choice"]');
      INSERT INTO "TeacherTaskWord" VALUES ('old-choice', 1, 'bank'), ('old-choice-v2', 1, 'bank');
      INSERT INTO "TeacherTaskRecipient" VALUES ('old-choice', 'open-user'), ('old-choice', 'fresh-user'),
        ('old-choice-v2', 'fresh-user');
      INSERT INTO "TeacherTaskBatch" ("id", "taskId", "userId", "day")
        VALUES ('open-batch', 'old-choice', 'open-user', '2026-12-16');
      INSERT INTO "TeacherTaskBatchWord" ("batchId", "wordId", "position") VALUES ('open-batch', 'bank', 1);
      INSERT INTO "StudySession" ("id", "userId", "kind", "active") VALUES ('open-session', 'open-user', 'LEARN', 1);
      INSERT INTO "StudyItem" ("id", "sessionId", "wordId", "position") VALUES ('open-item', 'open-session', 'bank', 0);
      INSERT INTO "TeacherStudyItemBatch" VALUES ('open-item', 'open-batch');
      INSERT INTO "LearnRound" ("sessionId", "phase") VALUES ('open-session', 'test');
      INSERT INTO "LearnRoundMember" ("sessionId", "round", "itemId", "position", "visited")
        VALUES ('open-session', 1, 'open-item', 0, 1);
      INSERT INTO "StudyAssessment" ("id", "itemId", "methods") VALUES ('open-assessment', 'open-item', '["choice"]');
      INSERT INTO "StudyAssessmentBatch" VALUES ('open-assessment', 'open-batch');
      INSERT INTO "StudyQuestion" ("id", "itemId", "submissionId", "options", "meaning", "meaningVersion", "assessmentMethod")
        VALUES ('open-question', 'open-item', 'open-submission', '["河流","银行"]', '银行', 1, 'choice');
      INSERT INTO "LearnRoundQuestion" ("id", "sessionId", "round", "position", "assessmentId", "questionId")
        VALUES ('open-entry', 'open-session', 1, 0, 'open-assessment', 'open-question');
    `);
  } finally {
    original.close();
  }
  execFileSync(process.execPath, ["scripts/migrate.mjs"]);
  ({ db } = await import("../lib/db.ts"));
  const { POST: rounds } = await import("../app/api/learn/rounds/route.ts");
  const { POST: publish } = await import("../app/api/host/teacher-tasks/route.ts");
  const { withHostStudentResolver } = await import("../lib/student-identity.ts");
  const { withHostTeacherTaskAuthorizer } = await import("../lib/host-teacher-tasks.ts");
  const { listStudentTeacherTasks } = await import("../lib/teacher-tasks.ts");
  const post = async (route, body) => {
    const response = await route(new Request("http://localhost", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    }));
    const result = await response.json();
    assert.equal(response.status, 200, JSON.stringify(result));
    return result;
  };
  const round = (hostStudentId, body = { action: "resume" }) =>
    withHostStudentResolver(async () => ({ hostStudentId }), () => post(rounds, body));
  const sendTask = (taskId, studentIds) => withHostTeacherTaskAuthorizer(async () => true, () =>
    post(publish, { taskId, studentIds, bookId: "upgrade-book", version: "v1", startPosition: 1, wordCount: 1,
      startDay: "2026-12-16", plannedDays: 1, publishedAt, assessmentMethods: ["choice"] }));
  assert.deepEqual(await sendTask("old-choice", ["fresh", "open"]), { taskId: "old-choice" });
  assert.deepEqual(await sendTask("new-choice", ["fresh"]), { taskId: "new-choice" });
  const old = await round("open");
  assert.equal(old.card.questionId, "open-question");
  assert.deepEqual(old.card.options, ["河流", "银行"]);
  assert.equal((await round("open", { action: "answer", questionId: "open-question",
    submissionId: "open-submission", answer: "银行" })).phase, "complete");
  const study = await round("fresh");
  let state = await round("fresh", { action: "start-test", sessionId: study.sessionId, round: study.round, revision: study.revision });
  assert.equal(state.total, 1);
  assert.equal(state.roundTotal, 2);
  const firstMode = state.card.mode;
  const counts = async () => Object.fromEntries((await listStudentTeacherTasks("fresh-user", now))
    .map(task => [task.taskId, task.passedCount]));
  for (const index of [0, 1]) {
    const { mode, questionId, submissionId } = state.card;
    const ids = { questionId, submissionId };
    if (mode === "choice") {
      assert.deepEqual([...state.card.options].sort(), ["河流", "银行"].sort());
      state = await round("fresh", { action: "answer", ...ids, answer: "银行" });
    } else {
      assert.equal(mode, "self-assessment");
      await round("fresh", { action: "reveal", ...ids });
      state = await round("fresh", { action: "self-assess", ...ids, passed: true });
    }
    assert.equal(state.completed, index);
    assert.deepEqual(await counts(), { "old-choice": index || Number(firstMode === "choice"),
      "old-choice-v2": index || Number(firstMode === "choice"), "new-choice": index || Number(firstMode === "self-assessment") });
  }
});
