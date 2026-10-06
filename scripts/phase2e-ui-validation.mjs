import { strict as assert } from "node:assert";
import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "@playwright/test";

const root = process.cwd();
const port = 3212;
const url = `http://127.0.0.1:${port}`;
const evidenceDir = join(root, "artifacts", "phase2e", "ui");
const nextBin = join(root, "node_modules", "next", "dist", "bin", "next");
const checks = [];

function record(name, status, detail = "") {
  checks.push({ name, status, detail });
}

async function waitForServer() {
  const startedAt = Date.now();
  let lastError = "";
  while (Date.now() - startedAt < 120000) {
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

async function validateViewport(browser, name, width, height) {
  const page = await browser.newPage({ viewport: { width, height } });
  const consoleErrors = [];
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.screenshot({ path: join(evidenceDir, `${name}-focus.png`), fullPage: true });
  await expectText(page, "Hi Shashank");
  await expectText(page, "Current mission");
  await expectText(page, "Command");
  await expectText(page, "Send command");
  await page.getByPlaceholder("RUN-, TASK-, TRACE-, EVD-, MEM-").first().waitFor({ timeout: 10000 });
  await expectText(page, "Confidence is split in Ops");
  await page.getByLabel("Command for BUNTY").fill("Inspect this project, identify the failing test, fix it, run the tests and verify the result.");
  await page.getByRole("button", { name: "Send command" }).click();
  await expectText(page, "VERIFIED");
  await expectText(page, "Open mission");
  await assertNoVisibleOverflow(page, `${name}-focus`);
  await page.getByRole("button", { name: "Ops", exact: true }).click();
  await page.locator("main.ops-shell").waitFor({ timeout: 10000 });
  await page.screenshot({ path: join(evidenceDir, `${name}-ops.png`), fullPage: true });
  await expectText(page, "BUNTY Command Center");
  await expectText(page, "Production");
  await expectText(page, "NOT_PROVEN");
  assert.equal(await page.locator("#knowledge").count(), 1, `${name} missing Knowledge / RAG section`);
  assert.equal(await page.locator("#backups").count(), 1, `${name} missing Backups / Recovery section`);
  await expectText(page, "SELECTED RECORD");
  await page.getByRole("button", { name: /Jev/i }).click();
  await expectText(page, "Authority");
  await expectText(page, "NONE");
  await expectText(page, "semantic_judgment");
  const openLinks = await page.locator("a").filter({ hasText: /^Open/ }).count();
  assert.ok(openLinks >= 3, `${name} needs explicit record drill-down links`);
  await assertNoVisibleOverflow(page, `${name}-ops`);
  const noPageOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 2);
  assert.equal(noPageOverflow, true, `${name} has unexpected page horizontal overflow`);
  const landmarkCount = await page.locator("main, nav, aside, section").count();
  assert.ok(landmarkCount >= 6, `${name} accessibility landmarks/regions missing`);
  assert.equal(consoleErrors.length, 0, `${name} console errors: ${consoleErrors.join(" | ")}`);
  await page.close();
  record(`playwright-${name}`, "PASS", `${width}x${height}`);
}

async function expectText(page, text) {
  await page.getByText(text, { exact: false }).first().waitFor({ timeout: 10000 });
}

async function assertNoVisibleOverflow(page, name) {
  const overflowing = await page.evaluate(() =>
    Array.from(document.querySelectorAll("button, .focus-stage, .focus-metric, .identity-metric, .trace-node"))
      .filter((element) => {
        const rect = element.getBoundingClientRect();
        return rect.width > 0 && element.scrollWidth > element.clientWidth + 2;
      })
      .map((element) => element.textContent?.replace(/\s+/g, " ").trim().slice(0, 80) ?? element.tagName),
  );
  assert.deepEqual(overflowing, [], `${name} has visible control/content overflow`);
}

await mkdir(evidenceDir, { recursive: true });
const server = spawn(process.execPath, [nextBin, "dev", "apps/web", "--webpack", "-p", String(port), "-H", "127.0.0.1"], {
  cwd: root,
  shell: false,
  stdio: ["ignore", "pipe", "pipe"],
  env: { ...process.env, NODE_ENV: "development" },
});

let serverOutput = "";
server.stdout.on("data", (chunk) => {
  serverOutput += chunk.toString();
});
server.stderr.on("data", (chunk) => {
  serverOutput += chunk.toString();
});

try {
  await waitForServer();
  record("next-dev-ready", "PASS", url);
  const browser = await chromium.launch();
  try {
    await validateViewport(browser, "desktop-1920", 1920, 1080);
    await validateViewport(browser, "desktop-1536", 1536, 864);
    await validateViewport(browser, "desktop-1440", 1440, 900);
    await validateViewport(browser, "desktop-1366", 1366, 768);
    await validateViewport(browser, "tablet", 900, 1100);
    await validateViewport(browser, "mobile", 390, 900);
  } finally {
    await browser.close();
  }
  await writeFile(join(evidenceDir, "phase2e-ui-validation.json"), JSON.stringify({ status: "PASS", url, checks }, null, 2), "utf8");
  console.log(`Phase 2E UI validation evidence written to ${join(evidenceDir, "phase2e-ui-validation.json")}`);
} catch (error) {
  await writeFile(join(evidenceDir, "phase2e-ui-validation.json"), JSON.stringify({ status: "FAIL", url, checks, error: String(error.stack ?? error.message ?? error), serverOutput }, null, 2), "utf8");
  throw error;
} finally {
  server.kill();
}
