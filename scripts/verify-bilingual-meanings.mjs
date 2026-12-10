import { run, runBrowser, withTestServer } from "./verification-server.mjs";

const npm = process.env.npm_execpath;
if (!npm) throw new Error("Run this verifier with npm run verify:01.");
run("Project typecheck", [npm, "run", "typecheck"]);
run("Bilingual API and content comparison", ["--import", "tsx", "--test", "tests/bilingual-meanings.test.mjs"]);
run("Fresh and legacy database verification", ["--import", "tsx", "--test", "tests/bilingual-meanings-upgrade.test.mjs"]);

await withTestServer({ label: "01" }, ({ origin, workspace, database }) =>
  runBrowser("scripts/verify-bilingual-meanings-browser.mjs", origin, workspace, database));
console.log("\n01 verification passed.");
