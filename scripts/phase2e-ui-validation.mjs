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
  await page.goto(url, { waitUntil: "networkidle" });
  await page.screenshot({ path: join(evidenceDir, `${name}-focus.png`), fullPage: true });
  await expectText(page, "Hi Shashank");
  await expectText(page, "Current mission");
  await expectText(page, "Ask BUNTY to build");
  await expectText(page, "Confidence is split in Ops");
  await assertNoVisibleOverflow(page, `${name}-focus`);
  await page.getByRole("button", { name: /Open Ops|Ops|Send/i }).first().click();
  await page.screenshot({ path: join(evidenceDir, `${name}-ops.png`), fullPage: true });
  await expectText(page, "BUNTY Command Center");
  await expectText(page, "Authority");
  await expectText(page, "NONE");
  await expectText(page, "Knowledge / RAG");
  await expectText(page, "Backups / Recovery");
  await page.getByRole("button", { name: /Jev/i }).click();
  await expectText(page, "semantic_judgment");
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
    await validateViewport(browser, "desktop", 1440, 960);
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
