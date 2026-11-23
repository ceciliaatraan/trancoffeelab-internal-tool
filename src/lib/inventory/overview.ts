import "server-only";
import { asc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { getAllBundleItems } from "./bundles";
import {
  computeTrueReservedQuantities,
  computeTrueShippedQuantities,
} from "./order-line-totals";

export type BundleComponentStatus = {
  name: string;
  available: number;
  quantityPerBundle: number;
};

export type InventoryOverviewRow = {
  inventoryId: string;
  productId: string;
  variantId: string | null;
  productName: string;
  variantName: string | null;
  sku: string;
  /** "I lager": ursprungslager, satt ENDAST av admin (Justera/Ny leverans) - ändras aldrig automatiskt av ordersystemet, se schema/catalog.ts. */
  quantity: number;
  /** Alltid det VERKLIGA antalet öppna ordrar just nu (se order-line-totals.ts) - inte den ackumulerade inventory.reserved_quantity-kolumnen, som bara används internt för butikens snabba lagerkoll i kassan. */
  reservedQuantity: number;
  alarmLevel: number;
  isBundle: boolean;
  /**
   * Komponent-beräknat antal kit för bundlar (används för larmnivå-
   * jämförelsen) - samma som `quantity` för vanliga rader. Ett kit har
   * inget eget ursprungslager (det byggs av komponenter), så bundlar
   * visar "-" i "I lager"-kolumnen på sidan trots att fältet finns här.
   */
  available: number;
  /**
   * Totalt skickat/levererat genom tiderna - alltid det VERKLIGA antalet
   * räknat direkt från ordrar med fulfillment_status = shipped (se
   * order-line-totals.ts), inte den ackumulerade inventory.shipped_
   * quantity-kolumnen (som bara används internt för kassan, av samma
   * skäl som reserved_quantity ovan). För en kit-rad är det här det
   * OEXPANDERADE antalet - hur många kit som faktiskt sålts/skickats
   * som HELA kit, inte utspritt på komponenterna.
   */
  shippedQuantity: number;
  /**
   * "Tillgängligt": hur många som är fria att sälja RIGHT NOW. Kan vara
   * NEGATIVT (minuslager) när "Sälj vid slut i lager" är påslaget och fler
   * sålts än som finns - fylls på av nästa leverans.
   * För vanliga rader: I lager minus Reserverat minus Skickat. För en
   * kit-rad: det komponent-beräknade antalet (`available` ovan) - kitet
   * har inget eget ursprungslager, så "I lager - reserverat - skickat"
   * gäller inte, men vad som går att BYGGA OCH SÄLJA just nu gör det.
   */
  sellableQuantity: number;
  /**
   * "Sälj vid slut i lager" (inventory.allow_backorder, se sellable.ts). För
   * ett kit: sant bara om ALLA komponenter har det påslaget - annars slutar
   * kitet säljas när någon komponent tar slut.
   */
  allowBackorder: boolean;
  bundleBreakdown: BundleComponentStatus[] | null;
};

/**
 * All lagerdata i katalogen, en rad per lagerförd enhet - bundlar (t.ex.
 * Komplett Kit) får sitt "I lager"-värde beräknat från komponenternas
 * fria lager i stället för sin egen (numera oanvända) lagerrad. Delas av
 * /inventory-sidan och dashboardens "under larmnivå"-widget så de aldrig
 * kan råka räkna olika.
 *
 * Reserverat/Skickat visas alltid som det VERKLIGA antalet räknat direkt
 * från ordrarna (order-line-totals.ts), oavsett om den ackumulerade
 * inventory.reserved_quantity-kolumnen råkat hamna fel - den kolumnen
 * används bara internt för butikens egen snabba lagerkoll i kassan
 * (se lib/queries/cart.ts), inte för vad som visas här.
 *
 * En produkts EGEN (variant-lösa) lagerrad visas ALDRIG här om
 * produkten har konfigurerade varianter (t.ex. "No Regrets Horse" med
 * "Malet kaffe"/"Kaffebönor") - ingen kund kan köpa produkten utan att
 * välja en variant (se toPublicProduct i public-products.ts, som redan
 * ignorerar den raden helt), så den är bara förvirrande dubbeldata på
 * lagersidan. Den underliggande inventory-raden finns kvar i databasen
 * (variant-tabellen är beroende av produktraden), den filtreras bara
 * bort härifrån.
 */
export async function getInventoryOverview(): Promise<InventoryOverviewRow[]> {
  // Fyra oberoende hämtningar - körs samtidigt (varje väntan kostar en tur
  // till databasen).
  const [rows, trueReserved, trueShipped, bundleItems] = await Promise.all([
    db
      .select({
        inventoryId: schema.inventory.id,
        productId: schema.inventory.productId,
        variantId: schema.inventory.variantId,
        quantity: schema.inventory.quantity,
        alarmLevel: schema.inventory.alarmLevel,
        allowBackorder: schema.inventory.allowBackorder,
        productName: schema.products.nameSv,
        productSku: schema.products.sku,
        variantName: schema.productVariants.nameSv,
        variantSku: schema.productVariants.sku,
      })
      .from(schema.inventory)
      .innerJoin(
        schema.products,
        eq(schema.inventory.productId, schema.products.id),
      )
      .leftJoin(
        schema.productVariants,
        eq(schema.inventory.variantId, schema.productVariants.id),
      )
      .orderBy(asc(schema.products.nameSv)),
    computeTrueReservedQuantities(),
    computeTrueShippedQuantities(),
    getAllBundleItems(db),
  ]);
  const bundlesByProduct = new Map<string, typeof bundleItems>();
  for (const item of bundleItems) {
    const list = bundlesByProduct.get(item.bundleProductId) ?? [];
    list.push(item);
    bundlesByProduct.set(item.bundleProductId, list);
  }

  const rowByKey = new Map(
    rows.map((row) => [`${row.productId}|${row.variantId ?? ""}`, row]),
  );

  const variantProductIds = new Set(
    rows.filter((row) => row.variantId !== null).map((row) => row.productId),
  );

  return rows.flatMap((row): InventoryOverviewRow[] => {
    const hasVariants = !row.variantId && variantProductIds.has(row.productId);
    if (hasVariants) return [];

    const key = `${row.productId}|${row.variantId ?? ""}`;
    const components = row.variantId
      ? undefined
      : bundlesByProduct.get(row.productId);

    if (!components || components.length === 0) {
      const reservedQuantity = trueReserved.expanded.get(key) ?? 0;
      const shippedQuantity = trueShipped.expanded.get(key) ?? 0;
      return [
        {
          inventoryId: row.inventoryId,
          productId: row.productId,
          variantId: row.variantId,
          productName: row.productName,
          variantName: row.variantName,
          sku: row.variantSku ?? row.productSku,
          quantity: row.quantity,
          reservedQuantity,
          alarmLevel: row.alarmLevel,
          isBundle: false,
          available: row.quantity,
          shippedQuantity,
          sellableQuantity: row.quantity - reservedQuantity - shippedQuantity,
          allowBackorder: row.allowBackorder,
          bundleBreakdown: null,
        },
      ];
    }

    const breakdown: BundleComponentStatus[] = components.map((item) => {
      const componentRow = rowByKey.get(
        `${item.componentProductId}|${item.componentVariantId ?? ""}`,
      );
      const componentKey = `${item.componentProductId}|${item.componentVariantId ?? ""}`;
      const available = componentRow
        ? componentRow.quantity -
          (trueReserved.expanded.get(componentKey) ?? 0) -
          (trueShipped.expanded.get(componentKey) ?? 0)
        : 0;
      const name = componentRow
        ? componentRow.variantName
          ? `${componentRow.productName} - ${componentRow.variantName}`
          : componentRow.productName
        : "Okänd komponent";
      return { name, available, quantityPerBundle: item.quantity };
    });

    // Kan bli negativt (minuslager) om en komponent sålts på minus.
    const available = Math.min(
      ...breakdown.map((c) => Math.floor(c.available / c.quantityPerBundle)),
    );
    const allowBackorder = components.every(
      (item) =>
        rowByKey.get(
          `${item.componentProductId}|${item.componentVariantId ?? ""}`,
        )?.allowBackorder === true,
    );

    // Kitet har inget eget ursprungslager, men VI VET hur många kit som
    // faktiskt beställts/skickats som HELA kit (oexpanderat - se
    // order-line-totals.ts) - så Reserverat/Skickat behöver inte visas
    // som "-" längre, bara "I lager"/Tillgängligt (som i stället visar
    // det komponent-beräknade "hur många går att bygga OCH sälja nu").
    return [
      {
        inventoryId: row.inventoryId,
        productId: row.productId,
        variantId: row.variantId,
        productName: row.productName,
        variantName: row.variantName,
        sku: row.variantSku ?? row.productSku,
        quantity: row.quantity,
        reservedQuantity: trueReserved.direct.get(key) ?? 0,
        alarmLevel: row.alarmLevel,
        isBundle: true,
        available,
        shippedQuantity: trueShipped.direct.get(key) ?? 0,
        sellableQuantity: available,
        allowBackorder,
        bundleBreakdown: breakdown,
      },
    ];
  });
}
