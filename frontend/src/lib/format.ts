export function formatVND(amount: number): string {
  return `${Math.round(Number(amount) || 0).toLocaleString("vi-VN")} ₫`;
}

/** A billed quantity with at most two decimals: an 80-minute hourly lesson is 1.333… hours, shown as 1,33. */
export function formatQuantity(quantity: number): string {
  return quantity.toLocaleString("vi-VN", { maximumFractionDigits: 2 });
}
