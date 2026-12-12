import { describe, expect, it } from "vitest";
import { buildSaleLines, customerEmailRequired, type KassaItem } from "./sale-lines";
import {
  buildSwishQrRequest,
  normalizeSwishNumber,
  swishMessageForSale,
  swishPayeeNumber,
} from "./swish-qr";
import { parseKassaPlace } from "./options";

const catalog: KassaItem[] = [
  { sku: "KIT-FULL", productId: "p1", variantId: null, name: "Komplett kit", priceOre: 34900, taxRate: 1075 },
  { sku: "PHIN-S", productId: "p2", variantId: "v1", name: "Phin-filter - Liten", priceOre: 19900, taxRate: 2500 },
];

describe("buildSaleLines", () => {
  it("räknar rader, summa och moms med kassans egna priser och slår ihop samma vara", () => {
    const sale = buildSaleLines(catalog, [
      { sku: "KIT-FULL", quantity: 1 },
      { sku: "PHIN-S", quantity: 1 },
      { sku: "KIT-FULL", quantity: 1 },
    ]);
    expect(sale.lines).toHaveLength(2);
    expect(sale.lines[0]).toMatchObject({ sku: "KIT-FULL", quantity: 2, totalOre: 69800 });
    expect(sale.totalOre).toBe(69800 + 19900);
    expect(sale.lines[1].taxOre).toBe(3980);
    expect(sale.taxOre).toBe(sale.lines[0].taxOre + 3980);
  });

  it("nekar tom försäljning, okänd vara och orimliga antal", () => {
    expect(() => buildSaleLines(catalog, [])).toThrow();
    expect(() => buildSaleLines(catalog, [{ sku: "OKÄND", quantity: 1 }])).toThrow(/Okänd vara/);
    expect(() => buildSaleLines(catalog, [{ sku: "KIT-FULL", quantity: 0 }])).toThrow();
    expect(() => buildSaleLines(catalog, [{ sku: "KIT-FULL", quantity: 1.5 }])).toThrow();
    expect(() => buildSaleLines(catalog, [{ sku: "KIT-FULL", quantity: 100 }])).toThrow(/Högst/);
  });
});

describe("customerEmailRequired", () => {
  const withIceCoffee: KassaItem[] = [
    ...catalog,
    { sku: "ISKAFFE", productId: "p3", variantId: null, name: "TRAN Iskaffe", priceOre: 4500, taxRate: 1200, emailOptional: true },
  ];

  it("e-post behövs inte när köpet bara innehåller kassa-varor", () => {
    expect(customerEmailRequired(withIceCoffee, ["ISKAFFE"])).toBe(false);
  });

  it("e-post krävs så fort en vanlig vara finns med", () => {
    expect(customerEmailRequired(withIceCoffee, ["ISKAFFE", "KIT-FULL"])).toBe(true);
    expect(customerEmailRequired(withIceCoffee, ["PHIN-S"])).toBe(true);
    expect(customerEmailRequired(withIceCoffee, ["OKÄND"])).toBe(true);
  });
});

describe("Swish-QR", () => {
  it("tar bara siffror ur Swish-numret", () => {
    expect(normalizeSwishNumber("123 456 78 90")).toBe("1234567890");
    expect(normalizeSwishNumber("")).toBeNull();
    expect(normalizeSwishNumber(undefined)).toBeNull();
  });

  it("använder TRAN:s nummer 123-694 96 06 om inget annat är inställt", () => {
    const original = process.env.SWISH_PAYEE_NUMBER;
    delete process.env.SWISH_PAYEE_NUMBER;
    expect(swishPayeeNumber()).toBe("1236949606");
    process.env.SWISH_PAYEE_NUMBER = "123-111 22 33";
    expect(swishPayeeNumber()).toBe("1231112233");
    if (original === undefined) delete process.env.SWISH_PAYEE_NUMBER;
    else process.env.SWISH_PAYEE_NUMBER = original;
  });

  it("låser mottagare, belopp i kronor och meddelande", () => {
    const body = buildSwishQrRequest("1234567890", 34950, swishMessageForSale(12));
    expect(body.payee).toEqual({ value: "1234567890", editable: false });
    expect(body.amount).toEqual({ value: 349.5, editable: false });
    expect(body.message).toEqual({ value: "TRAN kassa 12", editable: false });
  });
});

describe("parseKassaPlace", () => {
  it("läser sparat ställe och anteckning, och faller tillbaka vid skräp", () => {
    const raw = encodeURIComponent(JSON.stringify({ locationId: "abc", note: "Lunch" }));
    expect(parseKassaPlace(raw)).toEqual({ locationId: "abc", note: "Lunch" });
    expect(parseKassaPlace(encodeURIComponent(JSON.stringify({ locationId: 5 })))).toEqual({
      locationId: null,
      note: "",
    });
    expect(parseKassaPlace("%%%")).toEqual({ locationId: null, note: "" });
    expect(parseKassaPlace(undefined)).toEqual({ locationId: null, note: "" });
  });

  it("klarar ett procenttecken i ett redan avkodat värde", () => {
    expect(parseKassaPlace(JSON.stringify({ locationId: "abc", note: "50% av allt" }))).toEqual({
      locationId: "abc",
      note: "50% av allt",
    });
  });
});
