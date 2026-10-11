export type RuntimeTaskClass = "LIGHT" | "BACKEND" | "UI" | "UNIT_TEST" | "E2E" | "HEAVY_CERTIFICATION";
export type RuntimeService = "frontend" | "backend" | "database" | "browser" | "docker" | "test";

export interface RuntimeManifest {
  readonly projectId: string;
  readonly services?: readonly RuntimeService[];
  readonly dependencies?: readonly ("backend" | "api" | "database" | "frontend" | "browser" | "docker" | "test")[];
}

export interface RuntimeSelection {
  readonly status: "READY" | "HUMAN_DECISION";
  readonly taskClass: RuntimeTaskClass;
  readonly services: readonly RuntimeService[];
  readonly issues: readonly string[];
  readonly processPolicy: {
    readonly startOnlySelectedServices: true;
    readonly trackOnlyBuntyStartedProcesses: true;
    readonly cleanupOnlyBuntyOwnedProcesses: true;
    readonly neverKillUnrelatedUserProcesses: true;
  };
}

const ORDER: readonly RuntimeService[] = ["frontend", "backend", "database", "browser", "docker", "test"];
const KNOWN = new Set(["backend", "api", "database", "frontend", "browser", "docker", "test"]);
const own = {
  startOnlySelectedServices: true,
  trackOnlyBuntyStartedProcesses: true,
  cleanupOnlyBuntyOwnedProcesses: true,
  neverKillUnrelatedUserProcesses: true,
} as const;

function ordered(values: Set<RuntimeService>): readonly RuntimeService[] {
  return ORDER.filter((service) => values.has(service));
}

/** Pure classifier. It starts nothing and kills nothing; the project manifest remains the source of runtime needs. */
export function selectRuntimeServices(taskClass: RuntimeTaskClass, manifest: RuntimeManifest): RuntimeSelection {
  const dependencies = manifest.dependencies ?? [];
  const unknown = dependencies.filter((item) => !KNOWN.has(item));
  if (unknown.length > 0) {
    return { status: "HUMAN_DECISION", taskClass, services: [], issues: [`Unknown runtime dependency: ${unknown.join(", ")}.`], processPolicy: own };
  }
  const declared = new Set(manifest.services ?? []);
  const needs = new Set<RuntimeService>();
  const has = (service: RuntimeService | "api") => service === "api" ? dependencies.includes("api") || declared.has("backend") : dependencies.includes(service) || declared.has(service);

  if (taskClass === "LIGHT") {
    return { status: "READY", taskClass, services: [], issues: [], processPolicy: own };
  }
  if (taskClass === "BACKEND") {
    needs.add("backend");
    if (has("database")) needs.add("database");
  } else if (taskClass === "UI") {
    needs.add("frontend");
    needs.add("backend");
    needs.add("browser");
    if (has("database")) needs.add("database");
  } else if (taskClass === "UNIT_TEST") {
    needs.add("test");
    if (has("backend")) needs.add("backend");
    if (has("database")) needs.add("database");
  } else if (taskClass === "E2E") {
    needs.add("frontend");
    needs.add("backend");
    needs.add("browser");
    needs.add("test");
    if (has("database")) needs.add("database");
  } else if (taskClass === "HEAVY_CERTIFICATION") {
    needs.add("test");
    needs.add("docker");
  }
  return { status: "READY", taskClass, services: ordered(needs), issues: [], processPolicy: own };
}
