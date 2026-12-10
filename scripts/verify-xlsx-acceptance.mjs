import { run, runBrowser, withTestServer } from "./verification-server.mjs";
import { capacityLimits, verifyCapacity } from "./verify-xlsx-capacity.mjs";

const npm = process.env.npm_execpath;
if (!npm) throw new Error("Run with npm run verify:08.");
const mode = process.argv[2];
if (mode && mode !== "--capacity-only") throw new Error("Unknown verification option: " + mode);
const browser = "scripts/verify-xlsx-acceptance-browser.mjs";
const legacyBrowser = "scripts/verify-bilingual-meanings-browser.mjs";
// Exercise application defaults independently of any limits exported by the caller.
const defaultLimits = Object.fromEntries(Object.keys(capacityLimits).map(name => [name, undefined]));

if (mode !== "--capacity-only") run("08 project typecheck", [npm, "run", "typecheck"], { VOCAB_BASE_PATH: "" });
for (const basePath of mode === "--capacity-only" ? [""] : ["", "/vocabulary"]) {
  await withTestServer({ label: "08", basePath, overrides: defaultLimits }, async context => {
    const { origin, workspace, database } = context;
    console.log("\n== 08 path: " + (basePath || "/") + " ==");
    if (!basePath) await verifyCapacity(context);
    if (mode === "--capacity-only") return;
    run("08 public regression suite", [npm, "test"], { TEST_ORIGIN: origin, VOCAB_BASE_PATH: basePath });
    await runBrowser(browser, origin, workspace, database, [basePath]);
  });
}
if (mode !== "--capacity-only") {
  await withTestServer({ label: "08-legacy-edit" }, ({ origin, workspace, database }) =>
    runBrowser(legacyBrowser, origin, workspace, database));
}
console.log("\n08 " + (mode === "--capacity-only" ? "capacity" : "acceptance") + " passed.");
