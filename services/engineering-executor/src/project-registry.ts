import { join, resolve } from "node:path";
import type { BuntyId } from "../../../packages/contracts/src/ids.js";
import type { AuthenticatedPrincipal } from "../../../packages/contracts/src/auth.js";

export interface EngineeringProject {
  readonly id: BuntyId<"PRJ">;
  readonly name: string;
  readonly description: string;
  readonly fixtureSource: string;
  readonly repository: string;
  readonly testCommand: readonly string[];
}

const projectSpecs: readonly { readonly id: BuntyId<"PRJ">; readonly name: string; readonly description: string; readonly fixture: string }[] = [
  {
    id: "PRJ-FIXTUREDEFECT",
    name: "Storefront Utilities (fixture A)",
    description: "Controlled local Git fixture project for real engineering missions.",
    fixture: "defect-project",
  },
  {
    id: "PRJ-FIXTURECLEAN0",
    name: "Storefront Utilities (fixture B)",
    description: "Controlled local Git fixture project for real engineering missions.",
    fixture: "clean-project",
  },
];

export function executorRoot(root: string): string {
  return resolve(root, "artifacts", "executor");
}

export function engineeringProjects(root = process.cwd()): readonly EngineeringProject[] {
  return projectSpecs.map((spec) => ({
    id: spec.id,
    name: spec.name,
    description: spec.description,
    fixtureSource: resolve(root, "test-fixtures", "engineering", spec.fixture),
    repository: join(executorRoot(root), "repos", spec.fixture),
    testCommand: ["node", "--test", "--test-reporter=tap"],
  }));
}

export function isEngineeringProject(projectId: string): boolean {
  return projectSpecs.some((spec) => spec.id === projectId);
}

export function resolveEngineeringProject(projectId: string, principal: AuthenticatedPrincipal, root = process.cwd()): EngineeringProject {
  const project = engineeringProjects(root).find((item) => item.id === projectId);
  if (!project) throw new Error("Project is not registered for the engineering executor.");
  if (!principal.scope.projectIds.includes(project.id)) throw new Error("Principal is not authorized for this project.");
  return project;
}
