"use server";

import { eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireCurrentAdmin } from "@/lib/current-admin";
import { refreshOrderFromKustom, refreshOrdersFromKustomWithin } from "@/lib/orders/kustom-refresh";
import { syncPostnordForOrderWithReport, type PostnordLookupAttempt } from "@/lib/orders/postnord-auto-sync";

type Order = typeof schema.orders.$inferSelect;

/** Det som syns på ordern - ändras något av det laddas sidan om. */
function fingerprint(order: Order): string {
  return JSON.stringify([
    order.status,
    order.paymentStatus,
    order.fulfillmentStatus,
    order.capturedAmountOre,
    order.refundedAmountOre,
    order.orderAmountOre,
    order.labelTrackingNumber,
    order.cancelledAt?.toISOString() ?? null,
  ]);
}

/**
 * Läser om en order från Kustom och kollar PostNord-kopplingen - EFTER att
 * orderdetaljen visats (OrderLiveRefresh), i stället för att sidan väntar på
 * båda innan den alls visas. `changed` = sidan ska laddas om.
 */
export async function refreshOrderLiveAction(
  orderId: string,
): Promise<{ changed: boolean; attempts: PostnordLookupAttempt[] | null }> {
  await requireCurrentAdmin();
  const [initial] = await db.select().from(schema.orders).where(eq(schema.orders.id, orderId));
  if (!initial) return { changed: false, attempts: null };

  // Testordrar finns bara i Kustoms testmiljö - läses inte om.
  const order = initial.isTest ? initial : await refreshOrderFromKustom(initial);
  const { outcome, attempts } = await syncPostnordForOrderWithReport(order).catch((err) => {
    console.error("PostNord-synk misslyckades för order", order.orderNumber, err);
    return { outcome: "unchanged" as const, attempts: null };
  });

  const changed =
    fingerprint(initial) !== fingerprint(order) || outcome === "label_created" || outcome === "shipped";
  return { changed, attempts };
}

/**
 * Läser om de ej färdigdebiterade ordrarna på en sida av orderlistan från
 * Kustom - efter att listan visats (OrdersLiveRefresh). Högst ~8 s; det som
 * inte hinner klart fortsätter i bakgrunden. `changed` = listan ska laddas om.
 */
export async function refreshOrdersLiveAction(orderIds: string[]): Promise<{ changed: boolean }> {
  await requireCurrentAdmin();
  const ids = orderIds.filter((id) => typeof id === "string").slice(0, 100);
  if (ids.length === 0) return { changed: false };

  const before = await db.select().from(schema.orders).where(inArray(schema.orders.id, ids));
  const unsettled = before.filter(
    (order) => !order.isTest && (order.status === "AUTHORIZED" || order.status === "PART_CAPTURED"),
  );
  if (unsettled.length === 0) return { changed: false };

  const refreshed = await refreshOrdersFromKustomWithin(unsettled, 8000);
  if (!refreshed) return { changed: false };

  const after = await db.select().from(schema.orders).where(inArray(schema.orders.id, ids));
  const beforeById = new Map(before.map((order) => [order.id, fingerprint(order)]));
  return { changed: after.some((order) => beforeById.get(order.id) !== fingerprint(order)) };
}
