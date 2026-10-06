export function toCents(amount) {
  if (!Number.isFinite(amount)) throw new TypeError("amount must be a finite number");
  return Math.trunc(amount * 100);
}

export function fromCents(cents) {
  if (!Number.isInteger(cents)) throw new TypeError("cents must be an integer");
  return cents / 100;
}
