import { createHash } from "node:crypto";

// Only export commerce fields. The checkout ID itself grants access to the receipt.
export function purchaseSummary(order: Record<string, unknown>) {
  if (order.status !== "checkout_complete" || order.purchase_currency !== "SEK" ||
      typeof order.order_id !== "string" || !order.order_id || !Array.isArray(order.order_lines)) return null;
  let gross = 0, tax = 0, shipping = 0, discount = 0, subtotal = 0;
  const products: { item_id: string; quantity: number; net: number }[] = [];
  for (const line of order.order_lines) {
    if (!line || !Number.isSafeInteger(line.total_amount) || !Number.isSafeInteger(line.total_tax_amount)) return null;
    const net = line.total_amount - line.total_tax_amount;
    gross += line.total_amount;
    tax += line.total_tax_amount;
    if (line.type === "shipping_fee") shipping += net;
    else if (line.type === "discount") discount -= net;
    else if (line.type === "physical" && typeof line.reference === "string" && line.reference &&
             Number.isSafeInteger(line.quantity) && line.quantity > 0 && net >= 0) {
      subtotal += net;
      products.push({ item_id: line.reference, quantity: line.quantity, net });
    } else return null;
  }
  if (!products.length || gross !== order.order_amount || discount < 0 || discount > subtotal ||
      shipping < 0 || tax < 0 || (order.order_tax_amount != null && tax !== order.order_tax_amount)) return null;
  const value = subtotal - discount;
  // Split order discounts between SKUs, rounding cumulatively to avoid losing öre.
  let running = 0, allocated = 0;
  const items = products.map(({ item_id, quantity, net }) => {
    running += net;
    const target = subtotal ? Math.round(value * (running / subtotal)) : 0;
    const price = (target - allocated) / 100 / quantity;
    allocated = target;
    return { item_id, quantity, price };
  });
  return {
    transaction_id: createHash("sha256").update("ga4:" + order.order_id).digest("hex"),
    currency: "SEK", value: value / 100, shipping: shipping / 100, tax: tax / 100, items,
  };
}
