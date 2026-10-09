import { redactSandboxOutput } from "../../sandbox/src/docker-sandbox-runner.js";
import { protectedMatch, normalizeRepoPath, type ProtectedCategory } from "./protected-boundary.js";
import type { RepositoryIndex } from "./repo-index.js";
import { inScope, type WorkOrder } from "./work-order.js";

/**
 * DEC-042: protection means "never written by a work order", not "never read". A protected file the work order must build
 * on is READABLE_AS_DEPENDENCY and enters model context read-only; write enforcement is unchanged. Categories that hold
 * credentials, authorization, routing or gate material stay READ_DENIED even when a goal names them.
 */
/** Halt code when a required dependency is absent from model context; the model is never called. */
export const CONTEXT_INCOMPLETE_REQUIRED_DEPENDENCY = "CONTEXT_INCOMPLETE_REQUIRED_DEPENDENCY";

export type ReadAuthority = "READABLE_AS_DEPENDENCY" | "READ_DENIED";

/** Protected categories whose content may be shown to the model as a read-only dependency. Everything else is denied. */
export const READABLE_PROTECTED_CATEGORIES: readonly ProtectedCategory[] = ["SELF_DEVELOPMENT", "FROZEN", "EXECUTOR", "PROTECTED_DEPENDENCY"];

export interface ReadDecision {
  readonly authority: ReadAuthority;
  readonly reason: string;
  /** Set when a write rule protects the file; the file stays outside ALLOWED_WRITE_SCOPE. */
  readonly protectedFromWrite?: ProtectedCategory;
}

export function readAuthority(path: string, content?: string, closure?: ReadonlyMap<string, string>): ReadDecision {
  const match = protectedMatch(path, closure);
  if (match && !READABLE_PROTECTED_CATEGORIES.includes(match.category)) return { authority: "READ_DENIED", reason: `protected (${match.category}): ${match.reason}; never shown to the model`, protectedFromWrite: match.category };
  if (content !== undefined && redactSandboxOutput(content) !== content) return { authority: "READ_DENIED", reason: "contains credential-like material", ...(match ? { protectedFromWrite: match.category } : {}) };
  if (!match) return { authority: "READABLE_AS_DEPENDENCY", reason: "not protected" };
  return { authority: "READABLE_AS_DEPENDENCY", reason: `protected from write (${match.category}); readable as a dependency`, protectedFromWrite: match.category };
}

export interface RequiredDependency {
  readonly path: string;
  readonly source: "GOAL_REFERENCE";
  /** The goal wording that makes the file a requirement. */
  readonly phrase: string;
}

/** Wording that makes a named file a dependency the implementation must be written against. */
const DEPENDENCY_PHRASES = /\b(build(?:s|ing)? on(?: top of)?|implement(?:s|ing)? against|written against|use[sd]? (?:the )?(?:types?|api|apis|interfaces?|contract)(?: and \w+)? (?:from|of|in)|compatible with|extend(?:s|ing)?|on top of|reus(?:e|es|ing))\b/gi;
const REPO_PATH = /(?:^|[\s(`'"])((?:[A-Za-z0-9_.-]+\/)+[A-Za-z0-9_.-]+\.(?:[cm]?[jt]sx?|json|md))(?=$|[\s),`'";:]|\.(?:\s|$))/g;
/** How far after the phrase a path may appear and still belong to it. */
const PHRASE_WINDOW = 160;

/**
 * Files the work order says the implementation builds on: a repository path named shortly after a dependency phrase in the
 * GOAL or an acceptance criterion. Paths inside ALLOWED_SCOPE are editable, not dependencies.
 */
export function requiredDependencies(order: WorkOrder, index: RepositoryIndex): RequiredDependency[] {
  const known = new Set(index.files.map((file) => file.path));
  const found = new Map<string, RequiredDependency>();
  for (const text of [order.GOAL, ...order.ACCEPTANCE_CRITERIA]) {
    for (const phrase of text.matchAll(DEPENDENCY_PHRASES)) {
      const start = phrase.index ?? 0;
      const window = text.slice(start, start + PHRASE_WINDOW);
      for (const pathMatch of window.matchAll(REPO_PATH)) {
        const path = normalizeRepoPath(pathMatch[1] ?? "");
        if (!path || inScope(order, path) || found.has(path)) continue;
        if (!known.has(path) && !/\.(?:[cm]?[jt]sx?)$/.test(path)) continue;
        found.set(path, { path, source: "GOAL_REFERENCE", phrase: (phrase[0] ?? "").toLowerCase() });
      }
    }
  }
  return [...found.values()].sort((a, b) => a.path.localeCompare(b.path));
}
