import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { verifyDemoAcceptance } from "../scripts/verify-demo-acceptance.mjs";
import { runBrowser } from "../scripts/verification-server.mjs";

for (const [mode, expected] of [
  ["startup-failed", "待验收"], ["assertion", "失败"], ["unreported", "失败"], ["unreported-success", "失败"], ["ready", "通过"],
]) {
  test(`浏览器子进程 ${mode} 汇总为${expected}，两套接口回归各执行一次`, async t => {
    const workspace = await mkdtemp(join(tmpdir(), "vocab-demo-runner-"));
    t.after(() => rm(workspace, { recursive: true, force: true }));
    const fixture = join(workspace, "browser.mjs");
    const helper = new URL("../scripts/verification-browser.mjs", import.meta.url);
    await writeFile(fixture, `
import { strict as assert } from "node:assert";
import { reportBrowserPhase } from ${JSON.stringify(helper.href)};
const mode = process.argv[5];
if (mode === "startup-failed") {
  await reportBrowserPhase("startup-failed");
  process.exitCode = 1;
} else if (mode === "unreported") {
  process.exitCode = 1;
} else if (mode !== "unreported-success") {
  await reportBrowserPhase("ready");
  if (mode === "assertion") {
    try { assert.equal("actual", "expected"); } catch { process.exitCode = 1; }
  }
}
`);
    const regressions = [];
    const browsers = [];
    const { exitCode, results } = await verifyDemoAcceptance({
      typecheck: () => {},
      reset: () => {},
      regression: prefix => { regressions.push(prefix); },
      browser: prefix => {
        assert.deepEqual(regressions, ["", "/vocabulary"]);
        browsers.push(prefix);
        return runBrowser(fixture, "http://127.0.0.1:1", workspace, join(workspace, "browser.db"),
          [prefix === "" ? mode : "ready"], { reportPhase: true });
      },
      xlsx: () => {},
    });
    assert.deepEqual(regressions, ["", "/vocabulary"]);
    assert.deepEqual(browsers, ["", "/vocabulary"]);
    const browserResults = results.filter(({ stage }) => stage === "browser");
    assert.deepEqual(browserResults.map(({ basePath, status }) => [basePath, status]), [["", expected], ["/vocabulary", "通过"]]);
    assert.equal(exitCode, mode === "ready" ? 0 : 1);
  });
}
