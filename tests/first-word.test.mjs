import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

function dateInShanghai(instant) {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(instant);
}

test("演示账号完成新词组", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "vocab-first-word-"));
  const env = { ...process.env, DATABASE_URL: "file:" + join(dir, "learn.db").replaceAll("\\", "/"), VOCAB_LEARNING_TIME_ZONE: "Asia/Shanghai" };
  const savedUrl = process.env.DATABASE_URL;
  const savedZone = process.env.VOCAB_LEARNING_TIME_ZONE;
  let disconnect;
  t.after(async () => {
    await disconnect?.();
    if (savedUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = savedUrl;
    if (savedZone === undefined) delete process.env.VOCAB_LEARNING_TIME_ZONE;
    else process.env.VOCAB_LEARNING_TIME_ZONE = savedZone;
    await rm(join(dir, "learn.db"), { force: true });
    // Only remove the directory if Prisma left no additional files in it.
    await rmdir(dir);
  });
  execFileSync(process.execPath, ["scripts/migrate.mjs"], { env });
  execFileSync(process.execPath, ["--import", "tsx", "prisma/seed.ts"], { env });
  process.env.DATABASE_URL = env.DATABASE_URL;
  process.env.VOCAB_LEARNING_TIME_ZONE = env.VOCAB_LEARNING_TIME_ZONE;
  const { POST } = await import("../app/api/learn/route.ts");
  const { db } = await import("../lib/db.ts");
  disconnect = () => db.$disconnect();

  async function learn(data, expectedStatus = 200) {
    const response = await POST(new Request("http://localhost/api/learn", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(data),
    }));
    assert.equal(response.status, expectedStatus, await response.clone().text());
    return response.json();
  }

  const start = { action: "start" };
  const [group, otherTab] = await Promise.all([learn(start), learn(start)]);
  assert.equal(group.sessionId, otherTab.sessionId);
  assert.deepEqual(group.card, otherTab.card);
  assert.equal(group.total, 2);
  assert.equal(group.todayLearned, 0);

  await t.test("首次通过安排次日复习，重复提交返回原结果", async () => {
    const { card } = group;
    const answer = { action: "answer", questionId: card.questionId, submissionId: card.submissionId, answer: card.meaning };
    const [result, duplicate] = await Promise.all([learn(answer), learn(answer)]);
    assert.deepEqual(duplicate, result);
    assert.equal(result.correct, true);
    assert.equal(result.todayLearned, 1);
    const followingDay = new Date(new Date(result.firstLearnedAt).getTime() + 86_400_000);
    assert.equal(result.dueOn, dateInShanghai(followingDay));

    await learn({ ...answer, answer: card.options.find((option) => option !== card.meaning) }, 409);
    const resumed = await learn(start);
    assert.equal(resumed.sessionId, group.sessionId);
    assert.equal(resumed.todayLearned, 1);
    assert.equal(resumed.completed, 1);
    assert.notEqual(resumed.card.wordId, card.wordId);
  });

  await t.test("答错显示释义，刷新后同词重测且使用新提交标识", async () => {
    const { card } = await learn(start);
    const answer = {
      action: "answer", questionId: card.questionId, submissionId: card.submissionId,
      answer: card.options.find((option) => option !== card.meaning),
    };
    const missed = await learn(answer);
    assert.equal(missed.correct, false);
    assert.equal(missed.meaning, card.meaning);
    assert.equal(missed.dueOn, null);
    assert.equal(missed.todayLearned, 1);
    assert.deepEqual(await learn(answer), missed);

    const retry = await learn(start);
    assert.equal(retry.card.wordId, card.wordId);
    assert.notEqual(retry.card.questionId, card.questionId);
    assert.notEqual(retry.card.submissionId, card.submissionId);
    assert.deepEqual((await learn(start)).card, retry.card);

    const passed = await learn({
      action: "answer", questionId: retry.card.questionId, submissionId: retry.card.submissionId, answer: retry.card.meaning,
    });
    assert.equal(passed.finished, true);
    assert.equal(passed.todayLearned, 2);
    assert.equal((await learn(start)).card, null);
    assert.deepEqual(await learn(answer), missed);
  });
});
