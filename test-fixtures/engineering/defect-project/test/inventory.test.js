import assert from "node:assert/strict";
import { test } from "node:test";
import { createInventory } from "../src/inventory.js";

test("reserve decrements stock", () => {
  const inventory = createInventory({ A1: 5 });
  assert.equal(inventory.reserve("A1", 2), true);
  assert.equal(inventory.available("A1"), 3);
});

test("reserve refuses to oversell", () => {
  const inventory = createInventory({ A1: 1 });
  assert.equal(inventory.reserve("A1", 2), false);
  assert.equal(inventory.available("A1"), 1);
});

test("restock adds stock", () => {
  const inventory = createInventory();
  inventory.restock("B2", 4);
  assert.equal(inventory.available("B2"), 4);
});
