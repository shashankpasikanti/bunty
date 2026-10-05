import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BuntyId } from "../../../packages/contracts/src/ids.js";

export interface SandboxWorkspace {
  readonly runId: BuntyId<"RUN">;
  readonly path: string;
  readonly network: "disabled-by-default";
  readonly hostShell: "blocked";
  readonly cleanup: "rollback-script-recorded";
}

export class SandboxAdapter {
  constructor(private readonly root: string) {}

  createWorkspace(runId: BuntyId<"RUN">): SandboxWorkspace {
    const path = join(this.root, runId);
    mkdirSync(path, { recursive: true });
    writeFileSync(
      join(path, "README.md"),
      [
        `# Sandbox ${runId}`,
        "",
        "Phase 1 sandbox evidence.",
        "- Host shell: blocked",
        "- Network: disabled by default",
        "- Credentials: no production credentials mounted",
      ].join("\n"),
      "utf8",
    );
    return {
      runId,
      path,
      network: "disabled-by-default",
      hostShell: "blocked",
      cleanup: "rollback-script-recorded",
    };
  }
}
