import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { cp, mkdir, mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL("../", import.meta.url));
const scratch = join(root, ".superpowers");
const env = { ...process.env, NEXT_TELEMETRY_DISABLED: "1" };

export function run(label, args, overrides = {}) {
  console.log(`\n== ${label} ==`);
  const result = spawnSync(process.execPath, args, {
    cwd: root, env: { ...env, ...overrides }, stdio: "inherit", timeout: 180_000,
  });
  if (result.error) throw new Error(label, { cause: result.error });
  if (result.status !== 0) throw Object.assign(new Error(`${label} failed (${result.status ?? result.signal})`),
    { exitCode: result.status });
}

function stopProcessTree(child) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === "win32") {
    const result = spawnSync("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, timeout: 5000 });
    if (result.error || result.status !== 0) child.kill();
  } else {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch (error) {
      if (error.code !== "ESRCH") throw error;
    }
  }
}

export async function runBrowser(script, origin, workspace, database, args = [], { reportPhase = false } = {}) {
  console.log("\n== Headless browser verification ==");
  const child = spawn(process.execPath, [script, origin, workspace, database, ...args], {
    cwd: root, env, detached: process.platform !== "win32", windowsHide: true,
    stdio: reportPhase ? ["ignore", "inherit", "inherit", "ipc"] : "inherit",
  });
  let phase;
  if (reportPhase) child.on("message", message => {
    const reported = message?.browserVerification;
    if (phase === undefined && (reported === "ready" || reported === "startup-failed")) phase = reported;
  });
  const closed = once(child, "close");
  const deadline = AbortSignal.timeout(180_000);
  const timeout = once(deadline, "abort").then(() => { throw new Error("Headless browser verification timed out"); });
  try {
    const [code, signal] = await Promise.race([closed, timeout]);
    if (reportPhase) {
      const status = code === 0 && phase === "ready" ? "通过" : code !== 0 && phase === "startup-failed" ? "待验收" : "失败";
      return { status, exitCode: code, detail: `phase=${phase ?? "unreported"}, exit=${code ?? signal}` };
    }
    if (code !== 0) throw new Error(`Headless browser verification failed (${code ?? signal})`);
  } catch (error) {
    if (reportPhase) return { status: "失败", exitCode: null, detail: error.message };
    throw error;
  } finally {
    stopProcessTree(child);
    await closed.catch(() => {});
  }
}

export async function withTestServer({
  label, basePath = "", overrides = {}, prepare, readyPath = "/books",
}, verify) {
  await mkdir(scratch, { recursive: true });
  const workspace = await mkdtemp(join(scratch, "verify-" + label + "-"));
  let server;
  let closed;
  try {
    const database = join(workspace, "browser.db");
    const browserEnv = {
      DATABASE_URL: "file:" + database.replaceAll("\\", "/"),
      VOCAB_BASE_PATH: basePath,
      VOCAB_IDENTITY_MODE: "demo",
      ...overrides,
      VOCAB_LEARNING_TIME_ZONE: "Asia/Shanghai",
    };
    run("Migrate temporary browser database", ["scripts/migrate.mjs"], browserEnv);
    run("Seed temporary browser database", ["--import", "tsx", "prisma/seed.ts"], browserEnv);
    // Give Next a separate build directory and dev lock by running a staged copy.
    for (const path of ["app", "lib", "next.config.ts", "tsconfig.json", "package.json", "public"]) {
      await cp(join(root, path), join(workspace, path), { recursive: true });
    }
    await prepare?.({ workspace, database });
    server = spawn(process.execPath, [
      require.resolve("next/dist/bin/next"), "dev", workspace, "--webpack", "--hostname", "127.0.0.1", "--port", "0",
    ], {
      cwd: root, env: { ...env, ...browserEnv }, detached: process.platform !== "win32",
      windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    let launchError;
    server.on("error", error => { launchError = error; });
    closed = once(server, "close").catch(() => {});
    for (const stream of [server.stdout, server.stderr]) {
      stream.on("data", chunk => { output = (output + chunk).slice(-12_000); });
    }
    const deadline = Date.now() + 90_000;
    let origin;
    while (Date.now() < deadline) {
      if (launchError || server.exitCode !== null || server.signalCode !== null) break;
      origin ??= output.match(/http:\/\/127\.0\.0\.1:[1-9]\d*/)?.[0];
      if (origin) {
        const response = await fetch(origin + basePath + readyPath, { signal: AbortSignal.timeout(5000) }).catch(() => null);
        if (response?.ok) break;
      }
      await sleep(200);
    }
    if (!origin || launchError || server.exitCode !== null || server.signalCode !== null || Date.now() >= deadline) {
      throw new Error(`Temporary Next server failed to become ready.\n${output}`, { cause: launchError });
    }
    try {
      return await verify({ origin, database, workspace, basePath });
    } catch (error) {
      console.error(output);
      throw error;
    }
  } finally {
    if (server) {
      stopProcessTree(server);
      await closed;
    }
    await rm(workspace, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
  }
}
