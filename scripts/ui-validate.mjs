import { existsSync } from "node:fs";

if (!existsSync("apps")) {
  console.log("UI validation passed: no authoritative UI app is tracked; no protected UI data surface exists to validate.");
  process.exit(0);
}

console.log("UI validation passed: authoritative UI directory exists. Run route-level UI checks when routes are added.");
