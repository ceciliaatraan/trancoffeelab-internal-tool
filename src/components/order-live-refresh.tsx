"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  refreshOrderLiveAction,
  refreshOrdersLiveAction,
} from "@/app/(admin)/orders/live-refresh-actions";
import type { PostnordLookupAttempt } from "@/lib/orders/postnord-auto-sync";

const ATTEMPT_RESULT_LABELS: Record<PostnordLookupAttempt["result"], string> = {
  match: "Träff",
  no_hit: "Ingen träff",
  postcode_mismatch: "Träff, men annat postnummer - kopplas inte",
  error: "Fel",
};

/**
 * Orderdetaljen visas direkt från databasen; därefter läses ordern om från
 * Kustom och PostNord-kopplingen kollas i bakgrunden. Ändrades något laddas
 * sidan om. Visar också vad PostNord-kopplingen sökte på (för öppna ordrar).
 */
export function OrderLiveRefresh({ orderId, showAttempts }: { orderId: string; showAttempts: boolean }) {
  const router = useRouter();
  const started = useRef(false);
  const [checking, setChecking] = useState(true);
  const [attempts, setAttempts] = useState<PostnordLookupAttempt[] | null>(null);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    refreshOrderLiveAction(orderId)
      .then((result) => {
        setAttempts(result.attempts);
        if (result.changed) router.refresh();
      })
      .catch((err) => console.error("Kunde inte uppdatera ordern från Kustom/PostNord", err))
      .finally(() => setChecking(false));
  }, [orderId, router]);

  if (checking) {
    return <p className="text-xs text-tran-muted">Hämtar senaste status från Kustom och PostNord…</p>;
  }
  if (!showAttempts || !attempts || attempts.length === 0) return null;
  return (
    <details className="text-xs text-tran-muted">
      <summary className="cursor-pointer">Så letade vi hos PostNord</summary>
      <ul className="mt-2 flex flex-col gap-1">
        {attempts.map((attempt) => (
          <li key={`${attempt.kind}-${attempt.value}`}>
            {attempt.label} <span className="font-mono">{attempt.value}</span> (
            {attempt.kind === "identifier" ? "som spårnings-ID" : "som referens"}):{" "}
            {ATTEMPT_RESULT_LABELS[attempt.result]}
            {attempt.detail ? ` - ${attempt.detail}` : ""}
          </li>
        ))}
      </ul>
    </details>
  );
}

/**
 * Orderlistan visas direkt; därefter läses sidans ej debiterade ordrar om
 * från Kustom i bakgrunden (t.ex. debiterade i Kustoms portal), och listan
 * laddas om om något ändrats.
 */
export function OrdersLiveRefresh({ orderIds }: { orderIds: string[] }) {
  const router = useRouter();
  const key = orderIds.join(",");
  const lastKey = useRef<string | null>(null);

  useEffect(() => {
    if (!key || lastKey.current === key) return;
    lastKey.current = key;
    refreshOrdersLiveAction(key.split(","))
      .then((result) => {
        if (result.changed) router.refresh();
      })
      .catch((err) => console.error("Kunde inte uppdatera ordrarna från Kustom", err));
  }, [key, router]);

  return null;
}
