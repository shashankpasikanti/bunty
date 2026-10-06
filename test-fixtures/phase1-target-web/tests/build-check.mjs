import { existsSync, readFileSync } from "node:fs";

for (const path of ["src/index.html", "src/styles.css", "src/main.js"]) {
  if (!existsSync(path)) {
    throw new Error(`Missing required fixture file: ${path}`);
  }
}

const html = readFileSync("src/index.html", "utf8");
if (!html.includes("data-testid=\"workflow-board\"")) {
  throw new Error("Fixture workflow board test id missing");
}

console.log("fixture build check passed");
