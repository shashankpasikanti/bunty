import assert from "node:assert/strict";
import { test } from "node:test";
import { formatPrice } from "../src/format.js";

test("formats USD prices", () => {
  assert.equal(formatPrice(1234.5), "$1,234.50");
});
