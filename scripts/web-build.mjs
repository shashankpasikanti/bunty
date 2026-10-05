import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";

if (!existsSync("apps/web/package.json") && !existsSync("apps/web/next.config.js") && !existsSync("apps/web/next.config.mjs")) {
  console.log("Web build skipped: no authoritative apps/web surface is tracked in this baseline.");
  process.exit(0);
}

const result = spawnSync("npx", ["next", "build", "apps/web"], { stdio: "inherit", shell: true });
process.exit(result.status ?? 1);
