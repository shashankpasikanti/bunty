/**
 * DEC-041: every action BUNTY tells a human to take. A human-facing NEXT_ACTION, PENDING_APPROVAL action or gate message
 * names a command from this catalogue, or a HUMAN_DOCS_DECISION that names the exact governed file. tests/p5k checks the
 * catalogue against `node scripts/bunty.mjs --help` and `scripts/self-dev.mjs`, and every emitted action against it.
 */
export type HumanActionCli = "bunty" | "self-dev";

export interface HumanAction {
  readonly ID: string;
  readonly CLI: HumanActionCli;
  /** The subcommand (and sub-subcommand) exactly as the CLI dispatches it. */
  readonly COMMAND: string;
  readonly FLAGS: readonly string[];
  /** USR: a human identity under BUNTY_AUTH_MODE=development is required. */
  readonly AUTHORITY: "USR" | "NONE";
}

export const HUMAN_ACTIONS = {
  AUTOPILOT: { ID: "AUTOPILOT", CLI: "bunty", COMMAND: "autopilot", FLAGS: ["--as", "--project"], AUTHORITY: "USR" },
  STATUS: { ID: "STATUS", CLI: "bunty", COMMAND: "status", FLAGS: [], AUTHORITY: "NONE" },
  CONTINUE: { ID: "CONTINUE", CLI: "bunty", COMMAND: "continue", FLAGS: [], AUTHORITY: "NONE" },
  SYNC: { ID: "SYNC", CLI: "bunty", COMMAND: "sync", FLAGS: [], AUTHORITY: "NONE" },
  APPROVE: { ID: "APPROVE", CLI: "bunty", COMMAND: "approve", FLAGS: ["--as", "--mission"], AUTHORITY: "USR" },
  PREPARE: { ID: "PREPARE", CLI: "bunty", COMMAND: "prepare", FLAGS: ["--mission"], AUTHORITY: "NONE" },
  LINK: { ID: "LINK", CLI: "bunty", COMMAND: "link", FLAGS: ["--mission", "--work"], AUTHORITY: "NONE" },
  VERIFY: { ID: "VERIFY", CLI: "bunty", COMMAND: "verify", FLAGS: ["--as", "--mission"], AUTHORITY: "USR" },
  DECIDE: { ID: "DECIDE", CLI: "bunty", COMMAND: "decide", FLAGS: ["--as", "--decision", "--work", "--reason"], AUTHORITY: "USR" },
  VERIFICATION_AUTHORIZE: { ID: "VERIFICATION_AUTHORIZE", CLI: "bunty", COMMAND: "verification authorize", FLAGS: ["--as", "--work", "--patch", "--reason"], AUTHORITY: "USR" },
  MERGE: { ID: "MERGE", CLI: "bunty", COMMAND: "merge", FLAGS: ["--as", "--work"], AUTHORITY: "USR" },
  COMPLETE: { ID: "COMPLETE", CLI: "bunty", COMMAND: "complete", FLAGS: ["--as", "--mission"], AUTHORITY: "USR" },
  CAPABILITY_STATE_APPLY: { ID: "CAPABILITY_STATE_APPLY", CLI: "bunty", COMMAND: "capability-state apply", FLAGS: ["--as", "--proposal", "--decision", "--reason"], AUTHORITY: "USR" },
  ACCEPTANCE_SPEC_APPLY: { ID: "ACCEPTANCE_SPEC_APPLY", CLI: "bunty", COMMAND: "acceptance-spec apply", FLAGS: ["--as", "--proposal", "--decision", "--reason"], AUTHORITY: "USR" },
  CANCEL: { ID: "CANCEL", CLI: "bunty", COMMAND: "cancel", FLAGS: ["--as", "--mission", "--reason"], AUTHORITY: "USR" },
  REPLAN: { ID: "REPLAN", CLI: "bunty", COMMAND: "replan", FLAGS: ["--as", "--mission", "--reason"], AUTHORITY: "USR" },
  INCIDENTS: { ID: "INCIDENTS", CLI: "bunty", COMMAND: "incidents list", FLAGS: [], AUTHORITY: "NONE" },
  INCIDENTS_BACKFILL: { ID: "INCIDENTS_BACKFILL", CLI: "bunty", COMMAND: "incidents backfill", FLAGS: [], AUTHORITY: "NONE" },
  MAINTENANCE: { ID: "MAINTENANCE", CLI: "bunty", COMMAND: "maintenance", FLAGS: ["--apply", "--break-lease", "--as"], AUTHORITY: "NONE" },
  PROJECT_IMPORT: { ID: "PROJECT_IMPORT", CLI: "bunty", COMMAND: "project import", FLAGS: ["--project", "--confirm", "--as"], AUTHORITY: "USR" },
  PROJECT_CONTINUE: { ID: "PROJECT_CONTINUE", CLI: "bunty", COMMAND: "project continue", FLAGS: ["--project"], AUTHORITY: "NONE" },
  PROJECT_STATUS: { ID: "PROJECT_STATUS", CLI: "bunty", COMMAND: "project status", FLAGS: [], AUTHORITY: "NONE" },
  SELF_DEV_PLAN: { ID: "SELF_DEV_PLAN", CLI: "self-dev", COMMAND: "plan", FLAGS: ["--as", "--input"], AUTHORITY: "USR" },
  SELF_DEV_RUN: { ID: "SELF_DEV_RUN", CLI: "self-dev", COMMAND: "run", FLAGS: ["--as", "--work"], AUTHORITY: "USR" },
  SELF_DEV_DECIDE: { ID: "SELF_DEV_DECIDE", CLI: "self-dev", COMMAND: "decide", FLAGS: ["--as", "--roles", "--work", "--decision"], AUTHORITY: "USR" },
  SELF_DEV_PREFLIGHT: { ID: "SELF_DEV_PREFLIGHT", CLI: "self-dev", COMMAND: "preflight", FLAGS: ["--project"], AUTHORITY: "NONE" },
  SELF_DEV_ATTEST: { ID: "SELF_DEV_ATTEST", CLI: "self-dev", COMMAND: "attest", FLAGS: ["--as"], AUTHORITY: "USR" },
} as const satisfies Record<string, HumanAction>;

export type HumanActionId = keyof typeof HUMAN_ACTIONS;

/** Explicit human decisions that are not CLI commands: each names the governed file a human edits. */
export const HUMAN_DOCS_DECISIONS = {
  REGISTRY_UPDATE: "docs/roadmap/BUNTY_CAPABILITY_REGISTRY.json and docs/roadmap/BUNTY_BACKLOG.json",
  CAPABILITY_STATE: "docs/roadmap/BUNTY_CAPABILITY_REGISTRY.json (STATUS, VERIFICATION_LEVEL, EVIDENCE)",
  HARNESS_REMEDIATION: "docs/self-improvement/BUNTY_HARNESS_REMEDIATIONS.json",
  ACCEPTANCE_SPEC: "docs/self-improvement/BUNTY_ACCEPTANCE_SPECS.json",
  PROJECT_ENABLEMENT: "docs/roadmap/BUNTY_PROJECT_REGISTRY.json plus a decision record in docs/roadmap/BUNTY_DECISION_LOG.md",
  PROJECT_STATE_REVIEW: "the imported project's own .bunty/ files, reviewed and committed in that repository",
  CREDENTIAL: "the environment variable named in the message (never committed)",
  RESOURCES: "free memory, disk or Docker capacity on this machine",
} as const;

export type HumanDocsDecisionId = keyof typeof HUMAN_DOCS_DECISIONS;

const scriptOf = (cli: HumanActionCli) => (cli === "bunty" ? "node scripts/bunty.mjs" : "node scripts/self-dev.mjs");

/** Renders one catalogue command with its flag values; a flag without a value is printed bare (e.g. --confirm). */
export function humanCommand(id: HumanActionId, values: Readonly<Record<string, string | undefined>> = {}): string {
  const action: HumanAction = HUMAN_ACTIONS[id];
  const parts = [scriptOf(action.CLI), action.COMMAND];
  for (const flag of action.FLAGS) {
    const key = flag.slice(2);
    if (!(key in values)) continue;
    const value = values[key];
    parts.push(value === undefined || value === "" ? flag : `${flag} ${/\s/.test(value) ? `"${value}"` : value}`);
  }
  return parts.join(" ");
}

export const HUMAN_PLACEHOLDER = "USR-<YOU>";

export function docsDecision(id: HumanDocsDecisionId, what: string): string {
  return `Human decision (HUMAN_DOCS_DECISION ${id}): ${what} in ${HUMAN_DOCS_DECISIONS[id]}.`;
}

/** Every `node scripts/<cli>.mjs <command>` reference in a text, as [cli, command] pairs. */
export function referencedCommands(text: string): readonly { readonly cli: HumanActionCli; readonly command: string }[] {
  const found: { cli: HumanActionCli; command: string }[] = [];
  for (const match of text.matchAll(/node scripts\/(bunty|self-dev)\.mjs ([a-z][a-z-]*)(?: (apply|authorize|import|continue|status|list|backfill)\b)?/g)) {
    found.push({ cli: match[1] as HumanActionCli, command: match[3] ? `${match[2]} ${match[3]}` : match[2]! });
  }
  return found;
}

/** True when the text names only catalogue commands, or is an explicit human docs decision. */
export function isSupportedHumanAction(text: string): boolean {
  if (/HUMAN_DOCS_DECISION [A-Z_]+/.test(text) && referencedCommands(text).every((ref) => catalogueHas(ref.cli, ref.command))) return true;
  const refs = referencedCommands(text);
  return refs.length > 0 && refs.every((ref) => catalogueHas(ref.cli, ref.command));
}

export function catalogueHas(cli: HumanActionCli, command: string): boolean {
  return Object.values(HUMAN_ACTIONS).some((action: HumanAction) => action.CLI === cli && (action.COMMAND === command || (!command.includes(" ") && action.COMMAND.split(" ")[0] === command)));
}
