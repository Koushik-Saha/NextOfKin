"use client";

import { WifiOff } from "lucide-react";
import { useEffect, useState } from "react";
import { offlineCopyTime } from "@/components/pwa/offline-copies";
import { useOnline } from "./OnlineState";

/**
 * Offline, the card stays readable, with the time it was fetched. Opened offline (Step 19), that
 * is the time the service worker saved its copy; otherwise, when this page was drawn.
 */
export function OfflineStrip({ syncedAt }: { syncedAt: string }) {
  const online = useOnline();
  const [saved, setSaved] = useState<Date | null>(null);
  useEffect(() => {
    if (!online) void offlineCopyTime().then(setSaved);
  }, [online]);
  if (online) return null;
  const time = (saved ?? new Date(syncedAt)).toLocaleString(undefined, {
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
