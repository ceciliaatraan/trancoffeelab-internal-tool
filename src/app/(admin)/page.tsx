import { connection } from "next/server";
import Link from "next/link";
import { and, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { formatDateTime, formatOre, formatOreWhole } from "@/lib/format";
import { getInventoryOverview } from "@/lib/inventory/overview";
import {
  getAllTimeSalesOre,
  getDailySales,
  getRecentOrders,
  getTopProducts,
  summarizeDailySales,
} from "@/lib/dashboard/stats";
import { getFraktStatusByOrderId } from "@/lib/orders/frakt-status-for-orders";
import { SalesBarChart } from "@/components/sales-bar-chart";
import { TopProductsList } from "@/components/top-products-list";
import { FraktStatusStream } from "@/components/frakt-status-stream";
import { resolveFraktStatus } from "@/lib/orders/fulfillment-status";
import { customerDisplayName } from "@/lib/orders/customer-display-name";
import { scheduleBackgroundSync } from "@/lib/orders/postnord-auto-sync";
import { getLocationStats } from "@/lib/kassa/locations";
import { TableScroll } from "@/components/table-scroll";

// Ger bakgrundssynken mot Kustom/PostNord (scheduleBackgroundSync) tid att gå igenom
// alla öppna ordrar vid dygnets fulla genomgång.
export const maxDuration = 60;

export default async function DashboardPage() {
  // Så bakgrundssynken (Kustom/PostNord) bara startas vid riktiga
  // sidvisningar, aldrig när sidan förrenderas under bygget.
  await connection();
  scheduleBackgroundSync();
  const [
    daily,
    recentOrders,
    topProducts,
    unprocessedOrders,
    inventoryOverview,
    webhookErrors,
    allTimeSalesOre,
    kassaStats,
  ] = await Promise.all([
      getDailySales(30),
      getRecentOrders(8),
      getTopProducts(30, 5),
      db
        .select({ count: sql<number>`count(*)` })
        .from(schema.orders)
        .where(
          and(
            inArray(schema.orders.fulfillmentStatus, ["unfulfilled", "label_created"]),
            eq(schema.orders.isTest, false),
          ),
        ),
      getInventoryOverview(),
      db
        .select()
        .from(schema.webhookEvents)
        .where(and(eq(schema.webhookEvents.processed, false), isNotNull(schema.webhookEvents.errorMessage)))
        .orderBy(desc(schema.webhookEvents.receivedAt))
        .limit(5),
      getAllTimeSalesOre(),
      getLocationStats(),
    ]);

  const summary = summarizeDailySales(daily);
  const unprocessedCount = Number(unprocessedOrders[0]?.count ?? 0);
  const lowStock = inventoryOverview
    .filter((row) => row.available <= row.alarmLevel)
    .sort((a, b) => a.available - b.available);
  // Samma färgade badge/live PostNord-status som /orders-listan - se
  // frakt-status-for-orders.ts.
  // Väntas inte in - strömmas in när PostNord svarat (FraktStatusStream).
  const fraktStatusesPromise = getFraktStatusByOrderId(recentOrders);

  return (
    <div className="flex flex-col gap-10">
      <h1 className="text-4xl font-bold uppercase tracking-tight">Dashboard</h1>

      <section className="grid grid-cols-2 gap-6 sm:grid-cols-3 2xl:grid-cols-6">
        <div className="min-w-0 border border-tran-hairline p-4 xl:p-6">
          <p className="tran-label text-xs text-tran-muted">Försäljning idag</p>
          <p className="tran-tabular whitespace-nowrap text-lg xl:text-xl">{formatOreWhole(summary.todayOre)}</p>
        </div>
        <div className="min-w-0 border border-tran-hairline p-4 xl:p-6">
          <p className="tran-label text-xs text-tran-muted">Denna vecka</p>
          <p className="tran-tabular whitespace-nowrap text-lg xl:text-xl">{formatOreWhole(summary.weekOre)}</p>
        </div>
        <div className="min-w-0 border border-tran-hairline p-4 xl:p-6">
          <p className="tran-label text-xs text-tran-muted">Denna månad</p>
          <p className="tran-tabular whitespace-nowrap text-lg xl:text-xl">{formatOreWhole(summary.monthOre)}</p>
        </div>
        <div className="min-w-0 border border-tran-hairline p-4 xl:p-6">
          <p className="tran-label text-xs text-tran-muted">Snittorder (månad)</p>
          <p className="tran-tabular whitespace-nowrap text-lg xl:text-xl">{formatOreWhole(summary.monthAvgOrderOre)}</p>
        </div>
        <div className="min-w-0 border border-tran-hairline p-4 xl:p-6">
          <p className="tran-label text-xs text-tran-muted">Obehandlade ordrar</p>
          <p className="tran-tabular whitespace-nowrap text-lg xl:text-xl">{unprocessedCount}</p>
        </div>
        <div className="min-w-0 border border-tran-hairline p-4 xl:p-6">
          <p className="tran-label text-xs text-tran-muted">Genom tiderna</p>
          <p className="tran-tabular whitespace-nowrap text-lg xl:text-xl">{formatOreWhole(allTimeSalesOre)}</p>
        </div>
      </section>

      <section className="flex flex-col gap-4 border border-tran-hairline p-6">
        <h2 className="tran-label text-xs text-tran-muted">Försäljning, senaste 30 dagarna</h2>
        <SalesBarChart data={daily} />
      </section>

      <div className="grid grid-cols-1 gap-10 lg:grid-cols-3">
        <section className="flex flex-col gap-4 lg:col-span-2">
          <div className="flex items-baseline justify-between">
            <h2 className="tran-label text-xs text-tran-muted">Senaste ordrar</h2>
            <Link href="/orders" className="text-sm text-tran-muted hover:text-tran-red">
              Alla ordrar →
            </Link>
          </div>
          {recentOrders.length === 0 ? (
            <p className="text-sm text-tran-muted">Inga ordrar än.</p>
          ) : (
            <TableScroll>
              <table className="w-full border-collapse text-sm">
                <thead>
                  <tr className="tran-label border-b border-tran-hairline text-left text-xs text-tran-muted">
                    <th className="py-2 pr-4 font-medium">Order</th>
                    <th className="py-2 pr-4 font-medium">Kund</th>
                    <th className="py-2 pr-4 font-medium">Belopp</th>
                    <th className="py-2 pr-4 font-medium">Frakt</th>
                    <th className="py-2 pr-4 font-medium">Datum</th>
                  </tr>
                </thead>
                <tbody>
                  {recentOrders.map((order) => {
                    return (
                      <tr key={order.id} className="border-b border-tran-hairline">
                        <td className="py-3 pr-4">
                          <Link href={`/orders/${order.id}`} className="tran-tabular hover:text-tran-red">
                            #{order.orderNumber}
                          </Link>
                        </td>
                        <td className="max-w-[160px] truncate py-3 pr-4 text-tran-muted">
                          {customerDisplayName(order)}
                        </td>
                        <td className="tran-tabular py-3 pr-4">{formatOre(order.orderAmountOre)}</td>
                        <td className="py-3 pr-4">
                          <FraktStatusStream
                            statusesPromise={fraktStatusesPromise}
                            orderId={order.id}
                            base={resolveFraktStatus(order.fulfillmentStatus, null, null)}
                          />
                        </td>
                        <td className="tran-tabular py-3 pr-4 text-tran-muted">
                          {formatDateTime(order.createdAt)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </TableScroll>
          )}
        </section>

        <section className="flex flex-col gap-4">
          <h2 className="tran-label text-xs text-tran-muted">Mest sålda, senaste 30 dagarna</h2>
          <TopProductsList products={topProducts} />
        </section>
      </div>

      <section className="flex flex-col gap-4">
        <h2 className="tran-label text-xs text-tran-muted">Produkter under larmnivå</h2>
        {lowStock.length === 0 ? (
          <p className="text-sm text-tran-muted">Inga produkter under larmnivå.</p>
        ) : (
          <ul className="text-sm">
            {lowStock.map((row) => (
              <li key={row.inventoryId} className="border-b border-tran-hairline py-2">
                {row.productName}
                {row.variantName ? ` - ${row.variantName}` : ""}: {row.available} i lager
                (larmnivå {row.alarmLevel})
              </li>
            ))}
          </ul>
        )}
        <Link href="/inventory" className="text-sm text-tran-muted hover:text-tran-red">
          Gå till lager →
        </Link>
      </section>

      <section className="flex flex-col gap-4">
        <h2 className="tran-label text-xs text-tran-muted">Senaste webhook-fel</h2>
        {webhookErrors.length === 0 ? (
          <p className="text-sm text-tran-muted">Inga webhook-fel.</p>
        ) : (
          <ul className="text-sm">
            {webhookErrors.map((event) => (
              <li key={event.id} className="border-b border-tran-hairline py-2">
                <details>
                  <summary className="flex cursor-pointer list-none items-center gap-2 marker:hidden [&::-webkit-details-marker]:hidden">
                    <span className="min-w-0 flex-1 truncate text-tran-red">
                      {event.errorMessage}
                    </span>
                    <span className="shrink-0 text-tran-muted">
                      {formatDateTime(event.receivedAt)}
                    </span>
                  </summary>
                  <p className="mt-2 break-all whitespace-pre-wrap text-xs text-tran-red">
                    {event.errorMessage}
                  </p>
                </details>
              </li>
            ))}
          </ul>
        )}
        <Link href="/logs" className="text-sm text-tran-muted hover:text-tran-red">
          Gå till loggar →
        </Link>
      </section>

      <section className="flex flex-col gap-4">
        <div className="flex items-baseline justify-between">
          <h2 className="tran-label text-xs text-tran-muted">Kassa på plats (ingår inte i siffrorna ovan)</h2>
          <Link href="/kassa" className="text-sm text-tran-muted hover:text-tran-red">
            Öppna kassan →
          </Link>
        </div>
        <TableScroll>
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="tran-label border-b border-tran-hairline text-left text-xs text-tran-muted">
                <th className="py-2 pr-4 font-medium">Försäljningsställe</th>
                <th className="py-2 pr-4 text-right font-medium">Idag</th>
                <th className="py-2 pr-4 text-right font-medium">Denna månad</th>
                <th className="py-2 text-right font-medium">Totalt</th>
              </tr>
            </thead>
            <tbody>
              {kassaStats
                .filter((location) => !location.archived || location.allTimeOre > 0)
                .map((location) => (
                  <tr key={location.id} className="border-b border-tran-hairline">
                    <td className="py-3 pr-4">
                      {location.name}
                      {location.archived ? <span className="text-tran-muted"> (arkiverat)</span> : null}
                    </td>
                    <td className="tran-tabular py-3 pr-4 text-right">{formatOreWhole(location.todayOre)}</td>
                    <td className="tran-tabular py-3 pr-4 text-right">{formatOreWhole(location.monthOre)}</td>
                    <td className="tran-tabular py-3 text-right">{formatOreWhole(location.allTimeOre)}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </TableScroll>
      </section>
    </div>
  );
}
