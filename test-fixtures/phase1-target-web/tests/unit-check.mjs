import { readFileSync } from "node:fs";

const css = readFileSync("src/styles.css", "utf8");
if (!css.includes(".board")) {
  throw new Error("Expected board CSS");
}

console.log("fixture unit check passed");
