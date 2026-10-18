import { spawn } from "node:child_process";
import { join } from "node:path";

const root = process.cwd();
const nextBin = join(root, "node_modules", "next", "dist", "bin", "next");
const port = process.env.PORT ?? "3101";
const child = spawn(process.execPath, [nextBin, "dev", "apps/web", "--webpack", "-p", port, "-H", "127.0.0.1"], {
  cwd: root,
  stdio: "inherit",
  env: { ...process.env, NODE_ENV: "development", BUNTY_AUTH_MODE: "development" },
});

child.on("exit", (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exit(code ?? 1);
});
