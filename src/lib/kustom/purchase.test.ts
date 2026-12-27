import { expect, it } from "vitest";
import { purchaseSummary } from "./purchase";

const order = {
  status: "checkout_complete", purchase_currency: "SEK", order_id: "secret-order-id",
  order_amount: 25000, order_tax_amount: 5000, email: "private@example.org",
  order_lines: [
    { type: "physical", reference: "A", quantity: 2, total_amount: 20000, total_tax_amount: 4000 },
    { type: "physical", reference: "B", quantity: 1, total_amount: 5000, total_tax_amount: 1000 },
    { type: "shipping_fee", total_amount: 2500, total_tax_amount: 500 },
    { type: "discount", reference: "private-code", total_amount: -2500, total_tax_amount: -500 },
  ],
};

it("separates tax and shipping and allocates discounts without leaking receipt details", () => {
  const purchase = purchaseSummary(order);
  expect(purchase).toEqual({ transaction_id: expect.stringMatching(/^[a-f0-9]{64}$/),
    value: 180, currency: "SEK", tax: 50, shipping: 20,
    items: [{ item_id: "A", quantity: 2, price: 72 }, { item_id: "B", quantity: 1, price: 36 }] });
  expect(purchaseSummary(order)).toEqual(purchase);
});
it("omits incomplete or inconsistent orders", () => {
  for (const patch of [{ status: "checkout_incomplete" }, { order_amount: 0 }, { order_lines: [] }, { purchase_currency: "EUR" }])
    expect(purchaseSummary({ ...order, ...patch })).toBeNull();
});
