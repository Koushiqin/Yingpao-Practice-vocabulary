import assert from "node:assert/strict";

export async function browseAndStartRound({ click, visible }, readRound, checkCard = async () => {}) {
  while (true) {
    const state = await readRound();
    assert.equal(state.phase, "study");
    await visible(`学习 ${state.position} / ${state.roundTotal}`);
    await checkCard(state.card);
    if (!state.nextItemId) break;
    await click("下一个");
    await visible(`学习 ${state.position + 1} / ${state.roundTotal}`);
  }
  await click("开始测试");
  await visible("测试 1 / ");
}

export async function passRound({ click, visible }, readRound, meanings) {
  for (;;) {
    const state = await readRound();
    assert.equal(state.phase, "test");
    await visible(`测试 ${state.position} / ${state.roundTotal}`);
    await visible(state.card.spelling);
    const meaning = meanings[state.card.spelling];
    assert.ok(meaning, "Missing test fixture meaning for " + state.card.spelling);
    if (state.card.mode === "choice") {
      await click(meaning);
    } else {
      if (state.card.meaning === undefined) await click("揭晓释义");
      await visible(meaning);
      await click("想起来了");
    }
    if (state.position === state.roundTotal) break;
    await visible(`测试 ${state.position + 1} / ${state.roundTotal}`);
  }
  await visible("本组完成");
}
