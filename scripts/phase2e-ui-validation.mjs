import { strict as assert } from "node:assert";
import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "@playwright/test";

const root = process.cwd();
const port = 3212;
const url = `http://127.0.0.1:${port}`;
const evidenceDir = join(root, "artifacts", "phase2e", "ui");
const screenshotDir = join(root, "artifacts", "mission-ux-v2-1", "screenshots");
const nextBin = join(root, "node_modules", "next", "dist", "bin", "next");
const goldenCommand =
  "Inspect the selected authorized project. Find one real failing test or reproducible code defect, fix it, run the tests and verify the result. Do not deploy. Do not send external messages. No other project access. No security-policy changes.";
const opsRoutes = ["/ops", "/ops/runs", "/ops/context", "/ops/rag", "/ops/memory", "/ops/evidence", "/ops/self-dev", "/ops/decisions", "/ops/tools", "/ops/approvals", "/ops/backups", "/ops/health", "/ops/settings"];
const checks = [];
const matrix = [];
const audit = { surfaces: [], inertFound: [], linksChecked: 0, brokenLinks: [] };

function record(name, status, detail = "") {
  checks.push({ name, status, detail });
  console.log(`${status} ${name}${detail ? ` — ${detail}` : ""}`);
}

async function interact(page, row, action) {
  const entry = { surface: row.surface, label: row.label, elementType: row.elementType, expectedAction: row.expectedAction, dependency: row.dependency, authorizedState: row.authorizedState ?? "local reviewer principal", result: "", status: "FAIL" };
  try {
    entry.result = (await action()) ?? "OK";
    entry.status = "PASS";
  } catch (error) {
    entry.result = String(error.message ?? error).slice(0, 300);
    matrix.push(entry);
    throw new Error(`Interaction failed: ${row.surface} / ${row.label}: ${entry.result}`);
  }
  matrix.push(entry);
  return entry.result;
}

async function waitForServer() {
  const startedAt = Date.now();
  let lastError = "";
  while (Date.now() - startedAt < 180000) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
      lastError = `${response.status} ${response.statusText}`;
    } catch (error) {
      lastError = String(error.message ?? error);
    }
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  throw new Error(`Next server did not become ready: ${lastError}`);
}

async function expectText(page, text, timeout = 15000) {
  await page.getByText(text, { exact: false }).first().waitFor({ timeout });
}

async function goto(page, path) {
  await page.goto(`${url}${path}`, { waitUntil: "domcontentloaded", timeout: 90000 });
  await page.waitForLoadState("networkidle", { timeout: 30000 }).catch(() => undefined);
}

async function shot(page, name, fullPage = false) {
  await page.screenshot({ path: join(screenshotDir, `${name}.png`), fullPage, caret: "initial" });
}

async function assertZoom100(page, name) {
  const zoom = await page.evaluate(() => ({
    dpr: window.devicePixelRatio,
    scale: window.visualViewport?.scale ?? 1,
    htmlZoom: getComputedStyle(document.documentElement).zoom || "normal",
    bodyZoom: getComputedStyle(document.body).zoom || "normal",
    bodyTransform: getComputedStyle(document.body).transform,
  }));
  assert.equal(zoom.dpr, 1, `${name} devicePixelRatio`);
  assert.equal(zoom.scale, 1, `${name} visual viewport scale`);
  assert.ok(["normal", "1"].includes(String(zoom.htmlZoom)), `${name} html zoom ${zoom.htmlZoom}`);
  assert.ok(["normal", "1"].includes(String(zoom.bodyZoom)), `${name} body zoom ${zoom.bodyZoom}`);
  assert.equal(zoom.bodyTransform, "none", `${name} body transform`);
}

async function assertLayout(page, name) {
  const result = await page.evaluate(() => {
    const visible = (element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none";
    };
    const wrapped = [];
    for (const element of document.querySelectorAll("button, .mission-actions a, .ops-nav a, .focus-rail a, .mission-indicator a, .row-open")) {
      if (!visible(element)) continue;
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      let lineWrap = false;
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.textContent?.trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        const tops = new Set(Array.from(range.getClientRects()).filter((rect) => rect.width > 0).map((rect) => Math.round(rect.top)));
        if (tops.size > 1) lineWrap = true;
      }
      const textOverflow = element.scrollWidth > element.clientWidth + 2 && getComputedStyle(element).overflow !== "visible";
      if (lineWrap || textOverflow) wrapped.push((element.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 60));
    }
    const pageOverflow = document.documentElement.scrollWidth > document.documentElement.clientWidth + 2;
    return { wrapped, pageOverflow };
  });
  assert.deepEqual(result.wrapped, [], `${name}: control text wraps or overflows`);
  assert.equal(result.pageOverflow, false, `${name}: horizontal page overflow`);
}

async function auditSurface(page, surface) {
  const found = await page.evaluate(() => {
    const visible = (element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none";
    };
    const label = (element) => (element.getAttribute("aria-label") || element.textContent || element.getAttribute("placeholder") || element.tagName).replace(/\s+/g, " ").trim().slice(0, 70);
    const knownButton = (button) =>
      button.closest(".mode-control, .approval-actions, .trace-node") ||
      button.matches(".row-select, .send-button, .load-more");
    const elements = [];
    const inert = [];
    for (const element of document.querySelectorAll("a, button, summary, input, select, textarea, [role=button], [onclick]")) {
      if (!visible(element)) continue;
      const tag = element.tagName.toLowerCase();
      const item = { tag, label: label(element), href: tag === "a" ? element.getAttribute("href") : undefined, disabled: Boolean(element.disabled) };
      elements.push(item);
      if (tag === "a" && !item.href) inert.push({ ...item, reason: "link without href" });
      if (tag === "a" && item.href === "#") inert.push({ ...item, reason: "placeholder href" });
      if (tag === "a" && item.href?.startsWith("#") && item.href.length > 1 && !document.getElementById(item.href.slice(1))) inert.push({ ...item, reason: "anchor target missing" });
      if (tag === "button" && !knownButton(element)) inert.push({ ...item, reason: "button without a validated handler class" });
      if (tag === "button" && element.disabled && !element.title && !element.closest(".approval-actions, .approval-confirm") && !element.matches(".send-button")) inert.push({ ...item, reason: "disabled without explanation" });
    }
    for (const element of document.querySelectorAll("body *")) {
      if (!visible(element) || getComputedStyle(element).cursor !== "pointer") continue;
      if (element.closest("a, button, summary, label, input, select, textarea, [role=button], [role=radio]")) continue;
      inert.push({ tag: element.tagName.toLowerCase(), label: label(element), reason: "pointer cursor on non-interactive element" });
    }
    return { elements, inert };
  });
  audit.surfaces.push({ surface, interactiveElements: found.elements.length });
  audit.inertFound.push(...found.inert.map((item) => ({ surface, ...item })));
  return found.elements.filter((item) => item.tag === "a" && item.href && item.href.startsWith("/")).map((item) => item.href);
}

async function checkLinks(page, hrefs) {
  for (const href of [...new Set(hrefs)]) {
    const response = await page.request.get(`${url}${href}`);
    const body = await response.text();
    audit.linksChecked += 1;
    if (!response.ok() || body.includes("Record not found") || body.includes("not authorized to view")) audit.brokenLinks.push({ href, status: response.status() });
  }
}

async function submitMission(page, command = goldenCommand, projectId = "PRJ-FIXTURECLEAN0") {
  await goto(page, "/");
  await page.locator(".composer-row select").selectOption(projectId);
  await page.getByRole("radio", { name: "Execute" }).click();
  await page.getByLabel("Command for BUNTY").fill(command);
  await page.getByRole("button", { name: "Send command" }).click();
  await page.locator(".mission-primary-status").getByText("WAITING FOR APPROVAL").waitFor({ timeout: 20000 });
}

async function confirmAction(page, label) {
  const card = page.locator("#approval-card").first();
  await card.getByRole("button", { name: label, exact: true }).click();
  await card.getByRole("button", { name: `Confirm ${label}` }).click();
}

async function userGoldenFlow(page) {
  const steps = [];
  const step = (name, detail) => steps.push({ step: steps.length + 1, name, status: "PASS", detail });

  await goto(page, "/");
  await assertZoom100(page, "desktop-focus-home");
  await expectText(page, "Hi Shashank");
  await shot(page, "desktop-focus-home");

  await interact(page, { surface: "Focus", label: "Mode selector (Ask/Inspect/Plan/Execute)", elementType: "radio buttons", expectedAction: "select command mode", dependency: "client state" }, async () => {
    for (const mode of ["Ask", "Inspect", "Plan", "Execute"]) {
      await page.getByRole("radio", { name: mode }).click();
      assert.equal(await page.getByRole("radio", { name: mode }).getAttribute("aria-checked"), "true");
    }
    return "each mode becomes aria-checked";
  });
  await interact(page, { surface: "Focus", label: "Focus command + Send command", elementType: "textarea + button", expectedAction: "submit EXECUTE mission on an executor project", dependency: "POST /api/commands" }, async () => {
    await submitMission(page, goldenCommand, "PRJ-FIXTURECLEAN0");
    return "mission WAITING_FOR_APPROVAL";
  });
  step("Submit EXECUTE mission from Home", "POST /api/commands accepted");
  step("Mission becomes WAITING_FOR_APPROVAL", await page.locator(".mission-primary-status").innerText());

  await expectText(page, "Approval required");
  await expectText(page, "BUNTY has not changed any code yet.");
  await expectText(page, "No code has been changed yet.");
  step("Approval Required is immediately visible", "approval card + NO CODE CHANGED YET");

  const title = (await page.locator(".mission-title").first().innerText()).trim();
  assert.notEqual(title, goldenCommand);
  assert.ok(title.length < 80, "mission title should be a short summary");
  await interact(page, { surface: "Focus", label: "View original request", elementType: "details/summary", expectedAction: "reveal full raw command", dependency: "mission contract" }, async () => {
    await page.getByText("View original request").first().click();
    await expectText(page, "No security-policy changes.");
    return "full command revealed";
  });
  await shot(page, "desktop-focus-approval");

  await interact(page, { surface: "Focus", label: "Mission indicator Review", elementType: "link", expectedAction: "jump to approval card", dependency: "#approval-card" }, async () => {
    await page.locator(".mission-indicator").getByRole("link", { name: "Review" }).click();
    await page.waitForFunction(() => location.hash === "#approval-card");
    return "location.hash=#approval-card";
  });
  step("User clicks Review", "indicator link targets #approval-card");

  const card = page.locator("#approval-card").first();
  const cardText = await card.innerText();
  for (const expected of ["REVERSIBLE_WRITE", "No deployment", "No external communication", "No other project access", "No security-policy modification"]) {
    assert.ok(cardText.includes(expected), `approval card missing ${expected}`);
  }
  step("User sees exact permission and restrictions", "REVERSIBLE_WRITE + 4 restrictions");

  await interact(page, { surface: "Focus", label: "Approve & Continue", elementType: "button + confirm", expectedAction: "grant current APP-ID, start engineering executor", dependency: "POST /api/missions/:runId/actions" }, async () => {
    await confirmAction(page, "Approve & Continue");
    await page.locator(".mission-primary-status").getByText(/EXECUTING|NO DEFECT FOUND/).first().waitFor({ timeout: 30000 });
    return "executor started after approval";
  });
  step("User clicks Approve & Continue", "confirmed");
  await shot(page, "desktop-focus-running");
  await page.locator(".mission-primary-status").getByText("NO DEFECT FOUND").waitFor({ timeout: 180000 });
  step("User watches real execution state", "live SSE stages refreshed until a terminal state");
  await expectText(page, "No reproducible defect found. No code was changed.");
  const stageState = async (label) => (await page.locator(".timeline-step", { hasText: label }).first().innerText());
  assert.ok((await stageState("Inspecting repository")).includes("Passed"), "Inspecting repository should be Passed");
  assert.ok((await stageState("Reproducing problem")).includes("Passed"), "Reproducing problem should be Passed");
  assert.ok((await stageState("Applying patch")).includes("Skipped"), "Applying patch should be Skipped on a clean project");
  assert.ok((await stageState("Verifying")).includes("Passed"), "Verifying should be Passed");
  step("Mission completes honestly", "NO_DEFECT_FOUND with real stage results; no patch applied");

  await interact(page, { surface: "Focus", label: "Open Ops", elementType: "link", expectedAction: "navigate /ops", dependency: "route" }, async () => {
    await page.locator(".focus-topbar").getByRole("link", { name: "Open Ops" }).click();
    await page.waitForURL(`${url}/ops`);
    return page.url();
  });
  step("User opens Ops", "/ops");

  await interact(page, { surface: "Ops", label: "Open Mission (RUN)", elementType: "link", expectedAction: "open run record", dependency: "record route" }, async () => {
    await page.locator("#mission").getByRole("link", { name: "Open Mission" }).click();
    await page.waitForURL(/\/runs\/RUN-/);
    return page.url();
  });
  await interact(page, { surface: "Record", label: "Related TASK link", elementType: "link", expectedAction: "open task record", dependency: "record route" }, async () => {
    await page.locator(".related-link", { hasText: "TASKS" }).first().click();
    await page.waitForURL(/\/tasks\/TASK-/);
    return page.url();
  });
  await interact(page, { surface: "Record", label: "Open trace", elementType: "link", expectedAction: "open trace record", dependency: "record route" }, async () => {
    await page.getByRole("link", { name: "Open trace" }).first().click();
    await page.waitForURL(/\/traces\/TRACE-/);
    return page.url();
  });
  await interact(page, { surface: "Record", label: "Related EVIDENCE link", elementType: "link", expectedAction: "open evidence record", dependency: "record route" }, async () => {
    await page.locator(".related-link", { hasText: "EVIDENCE" }).first().click();
    await page.waitForURL(/\/evidence\/EVD-/);
    await shot(page, "desktop-record-detail");
    return page.url();
  });
  step("User follows RUN → TASK → TRACE → EVIDENCE", "all via visible links");

  await interact(page, { surface: "Record", label: "Focus nav link", elementType: "link", expectedAction: "return to Focus", dependency: "route" }, async () => {
    await page.locator(".record-nav").getByRole("link", { name: "Focus" }).click();
    await page.waitForURL(`${url}/`);
    return page.url();
  });
  await expectText(page, "Final result");
  const finalText = await page.locator(".final-result").innerText();
  for (const expected of ["NO DEFECT FOUND", "None — no code was changed", "8 tests, 8 pass, 0 fail", "VERIFIED", "no defect no change"]) {
    assert.ok(finalText.includes(expected), `final result missing "${expected}"`);
  }
  assert.ok(!finalText.includes("NOT_MEASURED"), "final result must show real test counts");
  step("User returns to Focus", "/");
  step("Final result is clear", "real test counts, verifier verdict and no-change outcome");
  await shot(page, "desktop-focus-final-result", true);

  await writeFile(join(evidenceDir, "mission-ux-v2-1-user-golden-flow.json"), JSON.stringify({ status: "PASS", requiresUrlEditing: false, requiresInternalIds: false, steps }, null, 2), "utf8");
  record("user-golden-flow", "PASS", `${steps.length} steps`);
}

async function approvalConsistencyFlow(page) {
  await submitMission(page);
  const focusId = await page.locator("#approval-card").getAttribute("data-approval-id");
  const runHref = await page.locator(".mission-actions").getByRole("link", { name: "Open Mission" }).first().getAttribute("href");
  await interact(page, { surface: "Mission page", label: "Open Mission", elementType: "link", expectedAction: "open mission page with approval", dependency: "record route" }, async () => {
    await page.locator(".focus-mission .mission-actions").getByRole("link", { name: "Open Mission" }).click();
    await page.waitForURL(/\/runs\/RUN-/);
    return page.url();
  });
  const missionId = await page.locator("#approval-card").first().getAttribute("data-approval-id");
  await shot(page, "desktop-mission", true);
  await goto(page, "/ops/approvals");
  await expectText(page, "CURRENT MISSION");
  const opsId = await page.locator("#approval-card").first().getAttribute("data-approval-id");
  assert.ok(focusId && focusId === missionId && missionId === opsId, `APP-ID mismatch: ${focusId} / ${missionId} / ${opsId}`);
  const currentRow = page.locator("#approvals tr", { hasText: "CURRENT MISSION" });
  assert.ok((await currentRow.innerText()).includes(focusId), "current approval row must show the same APP-ID");
  const historicalRow = page.locator("#approvals tr", { hasText: "HISTORICAL / OTHER" });
  assert.ok((await historicalRow.count()) >= 1, "historical approvals must be labelled separately");
  await shot(page, "desktop-ops-approvals");
  record("approval-id-consistency", "PASS", focusId);

  await interact(page, { surface: "Ops → Approvals", label: "Approve & Continue", elementType: "button + confirm", expectedAction: "grant same APP-ID from Ops", dependency: "POST /api/missions/:runId/actions" }, async () => {
    await confirmAction(page, "Approve & Continue");
    await page.locator("#approval-card").first().locator(".action-feedback.success").waitFor({ timeout: 20000 });
    await page.locator('#approval-card[data-approval-state="GRANTED"]').waitFor({ timeout: 20000 });
    return "approved from Ops; card shows GRANTED decision";
  });
  await goto(page, "/ops/approvals");
  assert.ok((await page.locator("#approvals tr", { hasText: "CURRENT MISSION" }).innerText()).includes("GRANTED"));
  await goto(page, "/");
  await page.locator(".mission-primary-status").getByText("NO DEFECT FOUND").waitFor({ timeout: 180000 });
  assert.equal(await page.locator("#approval-card").getAttribute("data-approval-state"), "GRANTED");
  assert.equal(await page.locator("#approval-card").getByRole("button", { name: "Approve & Continue", exact: true }).count(), 0);
  await goto(page, runHref);
  await page.locator(".mission-primary-status").getByText("NO DEFECT FOUND").waitFor({ timeout: 30000 });
  assert.ok((await page.locator(".final-result").innerText()).includes("None — no code was changed"), "a clean project must not claim a code change");
  record("approval-state-consistent-across-surfaces", "PASS", "Ops approval reflected in Focus and Mission page");
}

async function rejectAndCancelFlows(page) {
  await submitMission(page);
  await interact(page, { surface: "Focus", label: "Reject", elementType: "button + confirm", expectedAction: "deny current APP-ID, stop mission", dependency: "POST /api/missions/:runId/actions" }, async () => {
    await confirmAction(page, "Reject");
    await page.locator(".mission-primary-status").getByText("CANCELLED").waitFor({ timeout: 20000 });
    await expectText(page, "Approval rejected. No code was changed.");
    return "approval DENIED, mission CANCELLED";
  });
  await goto(page, "/ops/approvals");
  assert.ok((await page.locator("#approvals tr", { hasText: "CURRENT MISSION" }).innerText()).includes("DENIED"));

  await submitMission(page);
  await interact(page, { surface: "Focus", label: "Cancel Mission", elementType: "button + confirm", expectedAction: "cancel before execution", dependency: "POST /api/missions/:runId/actions" }, async () => {
    await confirmAction(page, "Cancel Mission");
    await expectText(page, "Mission cancelled before execution. No code was changed.");
    return "mission CANCELLED before execution";
  });
  await submitMission(page);
  await interact(page, { surface: "Focus", label: "Keep reviewing", elementType: "button", expectedAction: "dismiss confirmation without action", dependency: "client state" }, async () => {
    await page.locator("#approval-card").getByRole("button", { name: "Approve & Continue", exact: true }).click();
    await page.getByRole("button", { name: "Keep reviewing" }).click();
    await page.locator("#approval-card").getByRole("button", { name: "Approve & Continue", exact: true }).waitFor();
    await page.locator(".mission-primary-status").getByText("WAITING FOR APPROVAL").waitFor();
    return "no state change";
  });

  const failure = await page.request.post(`${url}/api/missions/RUN-DOESNOTEXIST01/actions`, { data: { action: "APPROVE", approvalId: "APP-FORGED0000001" } });
  assert.equal(failure.status(), 404);
  const forged = await page.request.post(`${url}/api/missions/${encodeURIComponent(await currentRunId(page))}/actions`, { data: { action: "APPROVE", approvalId: "APP-FORGED0000001" } });
  assert.equal(forged.status(), 400);
  assert.match((await forged.json()).reason, /does not match/i);
  const identity = await page.request.post(`${url}/api/missions/${encodeURIComponent(await currentRunId(page))}/actions`, { data: { action: "APPROVE", approvalId: await page.locator("#approval-card").getAttribute("data-approval-id"), userId: "USR-FORGED" } });
  assert.equal(identity.status(), 400);
  record("action-api-rejections", "PASS", "unknown run 404, forged APP-ID 400, forged identity 400");
}

async function currentRunId(page) {
  const href = await page.locator(".focus-mission .mission-actions").getByRole("link", { name: "Open Mission" }).getAttribute("href");
  return decodeURIComponent(href.split("/").pop());
}

async function opsInteractions(page) {
  await submitMission(page);
  await goto(page, "/ops");
  await page.locator(".approval-callout").getByRole("link", { name: "Review approval" }).waitFor();
  await shot(page, "desktop-ops-home");
  await interact(page, { surface: "Ops", label: "Review approval (callout)", elementType: "link", expectedAction: "open approvals surface with actions", dependency: "route" }, async () => {
    await page.locator(".approval-callout").getByRole("link", { name: "Review approval" }).click();
    await page.waitForURL(`${url}/ops/approvals`);
    await page.locator("#approval-card").getByRole("button", { name: "Approve & Continue", exact: true }).waitFor();
    return page.url();
  });
  await confirmAction(page, "Approve & Continue");
  await page.locator('#approval-card[data-approval-state="GRANTED"]').waitFor({ timeout: 20000 });
  await goto(page, "/ops");
  const density = await page.evaluate(() => {
    const top = (selector) => document.querySelector(selector)?.getBoundingClientRect().top ?? Infinity;
    const bottom = (selector) => document.querySelector(selector)?.getBoundingClientRect().bottom ?? Infinity;
    return { header: bottom(".ops-top"), mission: top("#mission"), graphTop: top(".graph-panel"), graphBottom: bottom(".graph-panel"), viewport: innerHeight };
  });
  assert.ok(density.header < density.viewport && density.mission < density.viewport && density.graphTop < density.viewport * 0.5, `Ops first viewport density: ${JSON.stringify(density)}`);
  record("ops-first-viewport-density-1920", "PASS", JSON.stringify(density));

  await interact(page, { surface: "Ops", label: "Graph node selection", elementType: "button", expectedAction: "select node into inspector", dependency: "graph read model" }, async () => {
    await page.locator(".trace-node button", { hasText: "Jev" }).click();
    await page.locator(".inspector").getByText("Authority").first().waitFor();
    return "inspector shows Jev authority";
  });
  await interact(page, { surface: "Ops", label: "Open full record (inspector)", elementType: "link", expectedAction: "open selected record", dependency: "record route" }, async () => {
    await page.locator(".trace-node button", { hasText: "Goal" }).click();
    await page.locator(".inspector").getByRole("link", { name: "Open full record" }).click();
    await page.waitForURL(/\/goals\/GOAL-/);
    return page.url();
  });
  await interact(page, { surface: "Browser", label: "Back", elementType: "history", expectedAction: "return to previous page", dependency: "browser history" }, async () => {
    await page.goBack({ waitUntil: "domcontentloaded" });
    await page.waitForURL(`${url}/ops`);
    return page.url();
  });
  await interact(page, { surface: "Ops", label: "View related run (inspector)", elementType: "link", expectedAction: "open run record", dependency: "record route" }, async () => {
    await page.locator(".trace-node button", { hasText: "Goal" }).click();
    await page.locator(".inspector").getByRole("link", { name: "View related run" }).click();
    await page.waitForURL(/\/runs\/RUN-/);
    return page.url();
  });
  await goto(page, "/ops");
  await interact(page, { surface: "Ops", label: "Open trace (inspector)", elementType: "link", expectedAction: "open trace record", dependency: "record route" }, async () => {
    await page.locator(".trace-node button", { hasText: "Goal" }).click();
    await page.locator(".inspector").getByRole("link", { name: "Open trace" }).click();
    await page.waitForURL(/\/traces\/TRACE-/);
    return page.url();
  });
  await goto(page, "/ops");
  await interact(page, { surface: "Ops", label: "Open record via keyboard Enter", elementType: "link", expectedAction: "keyboard navigation", dependency: "record route" }, async () => {
    await page.locator(".trace-node").first().getByRole("link", { name: "Open record" }).focus();
    await page.keyboard.press("Enter");
    await page.waitForURL(/\/goals\/GOAL-/);
    return page.url();
  });
  await goto(page, "/ops");
  await interact(page, { surface: "Ops", label: "Exact-ID lookup", elementType: "input + link", expectedAction: "open exact record", dependency: "record read model" }, async () => {
    const runId = await currentRunIdFromOps(page);
    await page.getByPlaceholder("RUN-, TASK-, TRACE-, EVD-, APP-").fill(runId);
    await page.locator(".global-id-search").getByRole("link", { name: "Open record" }).click();
    await page.waitForURL(/\/runs\/RUN-/);
    return runId;
  });
  await goto(page, "/ops");
  await interact(page, { surface: "Ops", label: "Activity filter", elementType: "input", expectedAction: "filter events", dependency: "client filter" }, async () => {
    const before = await page.locator(".event-row").count();
    await page.locator(".activity-panel input").fill("BACKUP_VERIFIED");
    const after = await page.locator(".event-row").count();
    assert.ok(after >= 1 && after < before, `filter ${before}->${after}`);
    return `${before} -> ${after} rows`;
  });

  await interact(page, { surface: "Ops", label: "Sidebar navigation (12 routes)", elementType: "links", expectedAction: "open each Ops surface", dependency: "Next routes" }, async () => {
    for (const route of opsRoutes) {
      await goto(page, "/ops");
      const link = page.locator(`.ops-nav a[href="${route}"]`);
      await link.click();
      await page.waitForURL(`${url}${route}`);
      assert.equal(await page.locator(`.ops-nav a[href="${route}"]`).getAttribute("aria-current"), "page");
    }
    return `${opsRoutes.length} routes opened`;
  });
  await goto(page, "/ops/approvals");
  await interact(page, { surface: "Ops sidebar", label: "Approvals opens approvals surface", elementType: "link", expectedAction: "approvals table visible", dependency: "route" }, async () => {
    await page.locator("#approvals").waitFor();
    assert.equal(await page.locator("#memory").count(), 0);
    return "only approvals surface rendered";
  });

  await goto(page, "/ops/evidence");
  await interact(page, { surface: "Ops → Evidence", label: "Table search", elementType: "input", expectedAction: "filter rows", dependency: "client filter" }, async () => {
    await page.locator("#evidence input").fill("TASK_GRAPH");
    const rowTexts = await page.locator("#evidence tbody tr").allInnerTexts();
    assert.ok(rowTexts.length >= 1, "TASK_GRAPH evidence should match");
    assert.ok(rowTexts.every((text) => text.includes("TASK_GRAPH")), "filtered rows must all match the query");
    await page.locator("#evidence input").fill("NO-SUCH-EVIDENCE-QUERY");
    assert.equal(await page.locator("#evidence tbody tr").count(), 0);
    await page.locator("#evidence input").fill("");
    return `${rowTexts.length} row(s) for TASK_GRAPH, 0 for nonsense`;
  });
  await interact(page, { surface: "Ops tables", label: "Show more", elementType: "button", expectedAction: "reveal more rows when a table exceeds its page size", dependency: "client pagination" }, async () => {
    for (const route of ["/ops/evidence", "/ops/rag", "/ops/memory", "/ops/context", "/ops/health", "/ops/tools"]) {
      await goto(page, route);
      const button = page.locator(".data-panel .load-more").first();
      if ((await button.count()) === 0) continue;
      const panelId = await page.evaluate(() => document.querySelector(".data-panel .load-more")?.closest(".data-panel")?.id ?? "");
      if (!panelId) continue;
      const panel = page.locator(`[id="${panelId}"]`);
      const before = await panel.locator("tbody tr").count();
      let after = before;
      for (let attempt = 0; attempt < 2 && after <= before; attempt += 1) {
        if ((await panel.locator(".load-more").count()) === 0) break;
        await panel.locator(".load-more").click();
        await page.waitForFunction(({ id, count }) => (document.getElementById(id)?.querySelectorAll("tbody tr").length ?? 0) > count, { id: panelId, count: before }, { timeout: 5000 }).catch(() => undefined);
        after = await panel.locator("tbody tr").count();
      }
      assert.ok(after > before, `${route}: Show more should reveal rows (${before} -> ${after})`);
      return `${route}: ${before} -> ${after}`;
    }
    await goto(page, "/ops/evidence");
    const meta = await page.locator("#evidence .section-title span").first().innerText();
    const total = Number.parseInt(meta, 10);
    assert.equal(await page.locator("#evidence tbody tr").count(), total, "without pagination every row must be visible");
    return `no table exceeds its page size; evidence shows all ${total} rows`;
  });
  await goto(page, "/ops/evidence");
  await interact(page, { surface: "Ops → Evidence", label: "Row select (preview)", elementType: "button", expectedAction: "preview record", dependency: "record read model" }, async () => {
    await page.locator("#evidence .row-select").first().click();
    await page.locator("#evidence .row-preview").waitFor();
    return "preview region shown";
  });
  await interact(page, { surface: "Ops → Evidence", label: "Table record Open", elementType: "link", expectedAction: "open EVD record", dependency: "record route" }, async () => {
    await page.locator("#evidence .row-open").first().click();
    await page.waitForURL(/\/evidence\/EVD-/);
    return page.url();
  });
  await goto(page, "/ops/backups");
  await interact(page, { surface: "Ops → Backups", label: "Backup record Open", elementType: "link", expectedAction: "open backup record", dependency: "record route" }, async () => {
    await page.locator("#backups .row-open").first().click();
    await page.waitForURL(/\/backups\//);
    await expectText(page, "BACKUP");
    return page.url();
  });
  await goto(page, "/ops/health");
  await interact(page, { surface: "Ops → Health", label: "Health record preview", elementType: "button", expectedAction: "show component evidence", dependency: "health read model" }, async () => {
    await page.locator("#health .row-select", { hasText: "pgvector" }).click();
    await page.locator("#health .row-preview").getByText("Phase 2D restore verification passed").first().waitFor();
    return "pgvector evidence shown";
  });
  await goto(page, "/ops/memory");
  await interact(page, { surface: "Ops → Memory", label: "Memory record Open", elementType: "link", expectedAction: "open MEM record", dependency: "record route" }, async () => {
    await page.locator("#memory .row-open").first().click();
    await page.waitForURL(/\/memory\/MEM-/);
    return page.url();
  });

  await interact(page, { surface: "Record", label: "Missing / stale record deep-link", elementType: "URL", expectedAction: "clear not-found state", dependency: "record route" }, async () => {
    await goto(page, "/runs/RUN-STALEDOESNOTEXIST");
    await expectText(page, "Record not found");
    await goto(page, "/approvals/APP-PHASE1STALE0000");
    await expectText(page, "Record not found");
    return "not-found rendered";
  });
  const denied = await page.request.get(`${url}/api/records/RUN-STALEDOESNOTEXIST`);
  assert.equal(denied.status(), 404);
  record("ops-interactions", "PASS", `${matrix.length} matrix rows so far`);
}

async function currentRunIdFromOps(page) {
  const href = await page.locator("#mission").getByRole("link", { name: "Open Mission" }).getAttribute("href");
  return decodeURIComponent(href.split("/").pop());
}

async function auditAllSurfaces(page) {
  const hrefs = [];
  await submitMission(page);
  hrefs.push(...(await auditSurface(page, "Focus (waiting for approval)")));
  const runHref = `/runs/${encodeURIComponent(await currentRunId(page))}`;
  await goto(page, runHref);
  hrefs.push(...(await auditSurface(page, "Mission page")));
  for (const route of opsRoutes) {
    await goto(page, route);
    hrefs.push(...(await auditSurface(page, `Ops ${route}`)));
    await assertLayout(page, `desktop ${route}`);
  }
  await goto(page, "/");
  await confirmAction(page, "Approve & Continue");
  await page.locator(".mission-primary-status").getByText("NO DEFECT FOUND").waitFor({ timeout: 180000 });
  hrefs.push(...(await auditSurface(page, "Focus (final result)")));
  for (const href of [...new Set(hrefs)].filter((item) => /^\/(runs|tasks|traces|evidence|goals|approvals|backups|memory|context|tools|mcp|documents|sources|chunks|files|findings)\//.test(item)).slice(0, 12)) {
    await goto(page, href);
    hrefs.push(...(await auditSurface(page, `Record ${href.split("/")[1]}`)));
  }
  await checkLinks(page, hrefs);
  assert.deepEqual(audit.inertFound, [], `Inert controls found: ${JSON.stringify(audit.inertFound.slice(0, 10))}`);
  assert.deepEqual(audit.brokenLinks, [], `Broken links: ${JSON.stringify(audit.brokenLinks)}`);
  record("inert-control-audit", "PASS", `${audit.surfaces.length} surfaces, ${audit.linksChecked} links resolved`);
}

async function viewportPass(browser, name, width, height, mode) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  const consoleErrors = [];
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  await goto(page, "/");
  await assertZoom100(page, name);
  await assertLayout(page, `${name} focus-home`);
  const modeHeights = await page.locator(".mode-control button").evaluateAll((buttons) => buttons.map((button) => Math.round(button.getBoundingClientRect().height)));
  assert.equal(new Set(modeHeights).size, 1, `${name} mode buttons should share one row height`);
  if (mode === "mobile" || mode === "tablet") await shot(page, `${mode}-focus`, mode === "mobile");
  await submitMission(page);
  await assertLayout(page, `${name} focus-approval`);
  const title = (await page.locator(".mission-title").first().innerText()).trim();
  assert.notEqual(title, goldenCommand, `${name} mission title must not be raw prompt`);
  if (mode === "mobile") await shot(page, "mobile-approval", true);
  await goto(page, "/ops");
  await assertLayout(page, `${name} ops`);
  if (mode === "tablet") await shot(page, "tablet-ops");
  await goto(page, `/runs/${encodeURIComponent(await currentRunIdFromOps(page))}`);
  await assertLayout(page, `${name} mission`);
  if (mode === "mobile") await shot(page, "mobile-mission", true);
  assert.deepEqual(consoleErrors, [], `${name} console errors`);
  await page.close();
  record(`viewport-${name}`, "PASS", `${width}x${height} @100%`);
}

await mkdir(evidenceDir, { recursive: true });
await mkdir(screenshotDir, { recursive: true });

let serverOutput = "";
function startServer(mode) {
  const args = mode === "dev" ? [nextBin, "dev", "apps/web", "--webpack", "-p", String(port), "-H", "127.0.0.1"] : [nextBin, "start", "apps/web", "-p", String(port), "-H", "127.0.0.1"];
  const child = spawn(process.execPath, args, {
    cwd: root,
    shell: false,
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, NODE_ENV: mode === "dev" ? "development" : "production", BUNTY_AUTH_MODE: "development" },
  });
  child.stdout.on("data", (chunk) => {
    serverOutput += chunk.toString();
  });
  child.stderr.on("data", (chunk) => {
    serverOutput += chunk.toString();
  });
  return child;
}

let serverMode = "dev";
let server = startServer(serverMode);
await new Promise((resolve) => setTimeout(resolve, 8000));
if (serverOutput.includes("Another next dev server is already running") || server.exitCode !== null) {
  server.kill();
  serverMode = "production (next start; another next dev server owns apps/web)";
  server = startServer("start");
}

try {
  await waitForServer();
  record("next-server-ready", "PASS", `${url} · ${serverMode}`);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
    const consoleErrors = [];
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text());
    });
    await userGoldenFlow(page);
    await approvalConsistencyFlow(page);
    await rejectAndCancelFlows(page);
    await opsInteractions(page);
    await auditAllSurfaces(page);
    assert.deepEqual(consoleErrors, [], `desktop-1920 console errors: ${consoleErrors.join(" | ")}`);
    await page.close();
    record("viewport-desktop-1920-flows", "PASS", "1920x1080 @100%");

    await viewportPass(browser, "desktop-1536", 1536, 864, "desktop");
    await viewportPass(browser, "desktop-1440", 1440, 900, "desktop");
    await viewportPass(browser, "desktop-1366", 1366, 768, "desktop");
    await viewportPass(browser, "tablet", 900, 1100, "tablet");
    await viewportPass(browser, "mobile", 390, 844, "mobile");
  } finally {
    await browser.close();
  }
  const failedRows = matrix.filter((row) => row.status !== "PASS");
  await writeFile(join(evidenceDir, "phase2e-interaction-matrix.json"), JSON.stringify({ status: failedRows.length === 0 ? "PASS" : "FAIL", rows: matrix.length, matrix, audit }, null, 2), "utf8");
  await writeFile(join(evidenceDir, "phase2e-ui-validation.json"), JSON.stringify({ status: "PASS", url, zoom: "100% (deviceScaleFactor 1, visualViewport.scale 1, no CSS zoom/transform)", checks }, null, 2), "utf8");
  console.log(`Mission UX V2.1 UI validation PASS: ${checks.length} checks, ${matrix.length} interactions, screenshots in ${screenshotDir}`);
} catch (error) {
  await writeFile(join(evidenceDir, "phase2e-interaction-matrix.json"), JSON.stringify({ status: "FAIL", rows: matrix.length, matrix, audit }, null, 2), "utf8");
  await writeFile(join(evidenceDir, "phase2e-ui-validation.json"), JSON.stringify({ status: "FAIL", url, checks, error: String(error.stack ?? error.message ?? error), serverOutput: serverOutput.slice(-6000) }, null, 2), "utf8");
  throw error;
} finally {
  server.kill();
}
