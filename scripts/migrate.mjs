import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";

const require = createRequire(import.meta.url);
const manifestPath = require.resolve("prisma/package.json");
const { bin } = require(manifestPath);
const cli = resolve(dirname(manifestPath), bin.prisma);

function run(args, input) {
  const result = spawnSync(process.execPath, [cli, ...args], {
    input,
    stdio: [input ? "pipe" : "inherit", "inherit", "inherit"],
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

// Opening SQLite first avoids a Prisma 6 migrate deploy error when creating
// the database on Windows. This read-only pragma also works on existing files.
if (process.platform === "win32") {
  run(["db", "execute", "--schema", "prisma/schema.prisma", "--stdin"], "PRAGMA user_version;\n");
}

run(["migrate", "deploy"]);
