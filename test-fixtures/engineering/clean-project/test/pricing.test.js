import assert from "node:assert/strict";
import { test } from "node:test";
import { applyDiscount, cartTotal } from "../src/pricing.js";

test("cart total sums line items exactly", () => {
  assert.equal(cartTotal([{ price: 19.99, quantity: 3 }, { price: 0.5, quantity: 2 }]), 60.97);
});

test("empty cart totals zero", () => {
  assert.equal(cartTotal([]), 0);
});

test("discount is applied in cents", () => {
  assert.equal(applyDiscount(10, 25), 7.5);
});

test("rejects negative quantities", () => {
  assert.throws(() => cartTotal([{ price: 1, quantity: -1 }]), RangeError);
});
