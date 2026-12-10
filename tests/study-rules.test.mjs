import assert from "node:assert/strict";
import test from "node:test";
import { isCorrectStudyAnswer, nextPassedReview, sampleNewWords } from "../lib/study-rules.ts";

test("新词从洗牌后的候选中限量抽取并保留原候选顺序", () => {
  const words = [{ id: "a" }, { id: "b" }, { id: "c" }];
  const reverse = items => items.reverse();

  assert.deepEqual(sampleNewWords(words, 2, reverse).map(word => word.id), ["c", "b"]);
  assert.deepEqual(words.map(word => word.id), ["a", "b", "c"]);
  assert.deepEqual(sampleNewWords([], 2, reverse), []);
});

test("选择题按原题释义判定，自评沿用用户的结果", () => {
  const question = { questionId: "question", submissionId: "submission" };
  assert.equal(isCorrectStudyAnswer({ ...question, action: "answer", answer: "预测" }, "预测"), true);
  assert.equal(isCorrectStudyAnswer({ ...question, action: "answer", answer: "预料" }, "预测"), false);
  assert.equal(isCorrectStudyAnswer({ ...question, action: "self-assess", passed: true }, "预测"), true);
  assert.equal(isCorrectStudyAnswer({ ...question, action: "self-assess", passed: false }, "预测"), false);
});

test("按实际通过的上海学习日推进五档，重测通过从第零档重排", t => {
  const previousZone = process.env.VOCAB_LEARNING_TIME_ZONE;
  process.env.VOCAB_LEARNING_TIME_ZONE = "Asia/Shanghai";
  t.after(() => {
    if (previousZone === undefined) delete process.env.VOCAB_LEARNING_TIME_ZONE;
    else process.env.VOCAB_LEARNING_TIME_ZONE = previousZone;
  });
  const now = new Date("2026-12-09T16:30:00Z");
  const expectedDays = ["2026-12-12", "2026-12-14", "2026-12-17", "2026-12-25", null];

  for (const [stage, dueOn] of expectedDays.entries()) {
    assert.deepEqual(nextPassedReview({ stage, pendingRetest: false }, now), {
      stage: stage + 1, pendingRetest: false, dueOn,
    });
  }
  assert.deepEqual(nextPassedReview({ stage: 3, pendingRetest: true }, now), {
    stage: 0, pendingRetest: false, dueOn: "2026-12-11",
  });
});
