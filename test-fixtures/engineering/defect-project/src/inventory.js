export function createInventory(initial = {}) {
  const stock = new Map(Object.entries(initial));
  return {
    available(sku) {
      return stock.get(sku) ?? 0;
    },
    reserve(sku, quantity) {
      const current = stock.get(sku) ?? 0;
      if (quantity > current) return false;
      stock.set(sku, current - quantity);
      return true;
    },
    restock(sku, quantity) {
      stock.set(sku, (stock.get(sku) ?? 0) + quantity);
    },
  };
}
