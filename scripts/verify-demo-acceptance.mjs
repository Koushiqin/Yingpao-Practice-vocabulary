import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { run, runBrowser, withTestServer } from "./verification-server.mjs";

const basePaths = ["", "/vocabulary"];
const resetTest = "tests/demo-reset.test.mjs";
const demoScript = "scripts/verify-demo-acceptance-browser.mjs";
const xlsxScript = "scripts/verify-xlsx-acceptance-browser.mjs";

export async function verifyDemoAcceptance(steps) {
  const results = [];
  async function record(stage, basePath, command, execute) {
    let result;
    try {
      result = await execute(basePath) ?? { status: "通过", exitCode: 0 };
    } catch (error) {
      result = { status: "失败", exitCode: error.exitCode ?? null, detail: error.message };
    }
    results.push({ stage, basePath, command, ...result });
  }
  await record("typecheck", "", "npm run typecheck", steps.typecheck);
  await record("reset", "", "node --import tsx --test " + resetTest, steps.reset);
  for (const path of basePaths) await record("regression", path, "npm test", steps.regression);
  for (const path of basePaths) {
    await record("browser", path, demoScript, steps.browser);
    await record("xlsx", path, xlsxScript, steps.xlsx);
  }
  return { exitCode: results.some(({ status }) => status !== "通过") ? 1 : 0, results };
}

async function checkScreenshots(directory) {
  const names = ["home", "books", "learn", "review"].flatMap(page => [page + "-360", page + "-1440"]);
  for (const name of [...names, "review-feedback"]) {
    const png = await readFile(join(directory, name + ".png"));
    if (png.length < 24 || png.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") {
      throw new Error(`Invalid acceptance screenshot: ${name}`);
    }
  }
}

async function main() {
  const npm = process.env.npm_execpath;
  if (!npm) throw new Error("Run with npm run verify:12.");
  const runId = new Date().toISOString().replaceAll(/[:.]/g, "-") + "-" + process.pid;
  const evidence = join(".superpowers", "verify-12", runId, "screenshots");
  const { exitCode, results } = await verifyDemoAcceptance({
    typecheck: () => run("12 TypeScript", [npm, "run", "typecheck"], { VOCAB_BASE_PATH: "" }),
    reset: () => run("12 demo reset", ["--import", "tsx", "--test", resetTest]),
    regression: basePath => withTestServer({ label: "12-regression", basePath }, ({ origin }) =>
      run("12 regression " + (basePath || "/"), [npm, "test"], { TEST_ORIGIN: origin, VOCAB_BASE_PATH: basePath })),
    browser: basePath => {
      const screenshots = join(evidence, basePath ? "vocabulary" : "root");
      return withTestServer({ label: "12-demo", basePath }, ({ origin, workspace, database }) =>
        runBrowser(demoScript, origin, workspace, database, [basePath, screenshots], { reportPhase: true }))
        .then(async result => {
          if (result.status === "通过") await checkScreenshots(screenshots);
          return result;
        });
    },
    xlsx: basePath => withTestServer({ label: "12-xlsx", basePath }, ({ origin, workspace, database }) =>
      runBrowser(xlsxScript, origin, workspace, database, [basePath], { reportPhase: true })),
  });
  console.log("\n== Task 12 acceptance summary ==");
  for (const { stage, basePath, command, status, exitCode: code, detail } of results) {
    console.log(`${basePath || "/"} ${stage}: ${status} | ${command} | exit=${code ?? "—"}${detail ? " | " + detail : ""}`);
  }
  console.log("Screenshots: " + evidence);
  process.exitCode = exitCode;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) await main();
