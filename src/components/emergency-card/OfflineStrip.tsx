"use client";

import { WifiOff } from "lucide-react";
import { useOnline } from "./OnlineState";

/** Offline, the card already on screen stays readable, with the time it was fetched. */
export function OfflineStrip({ syncedAt }: { syncedAt: string }) {
  const online = useOnline();
  if (online) return null;
  const time = new Date(syncedAt).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  return (
    <p
      role="status"
      className="type-caption flex items-center gap-2 rounded-card bg-panel px-3 py-2 text-ink-2"
    >
      <WifiOff aria-hidden className="size-4 shrink-0" />
      You’re offline. Last synced {time}.
    </p>
  );
}
