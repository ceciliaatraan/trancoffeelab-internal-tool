import { Suspense } from "react";
import type { FraktStatus } from "@/lib/orders/fulfillment-status";
import { FraktStatusBadge } from "@/components/frakt-status-badge";

async function LiveBadge({
  statusesPromise,
  orderId,
  base,
}: {
  statusesPromise: Promise<Map<string, FraktStatus>>;
  orderId: string;
  base: FraktStatus;
}) {
  const status = (await statusesPromise).get(orderId) ?? base;
  return <FraktStatusBadge kind={status.kind} label={status.label} />;
}

/**
 * Fraktstatus som visas direkt från databasen (`base`) och byts mot PostNords
 * live-status när den kommit (getFraktStatusByOrderId) - listan väntar
 * aldrig på PostNord innan den visas.
 */
export function FraktStatusStream({
  statusesPromise,
  orderId,
  base,
}: {
  statusesPromise: Promise<Map<string, FraktStatus>>;
  orderId: string;
  base: FraktStatus;
}) {
  return (
    <Suspense fallback={<FraktStatusBadge kind={base.kind} label={base.label} />}>
      <LiveBadge statusesPromise={statusesPromise} orderId={orderId} base={base} />
    </Suspense>
  );
}
