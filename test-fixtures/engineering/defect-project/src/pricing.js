import { fromCents, toCents } from "./money.js";

export function lineTotalCents(item) {
  if (!Number.isInteger(item.quantity) || item.quantity < 0) throw new RangeError("quantity must be a non-negative integer");
  return toCents(item.price) * item.quantity;
}

export function cartTotal(items) {
  return fromCents(items.reduce((sum, item) => sum + lineTotalCents(item), 0));
}

export function applyDiscount(amount, percent) {
  if (percent < 0 || percent > 100) throw new RangeError("percent must be between 0 and 100");
  const cents = toCents(amount);
  return fromCents(cents - Math.round((cents * percent) / 100));
}
