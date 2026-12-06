"use client";

// The page side of public/sw.js. These names must match the ones there (a test checks).
export const PAGES_CACHE = "nok-pages-v1";
export const SYNCED_HEADER = "x-nok-synced-at";
/** In development, file names do not change with their contents: the worker skips cache-first. */
export const SW_URL = process.env.NODE_ENV === "development" ? "/sw.js?dev" : "/sw.js";

const canCache = () => typeof window !== "undefined" && "caches" in window;

/** When this page's saved copy was fetched, if there is one. */
export async function offlineCopyTime(): Promise<Date | null> {
  if (!canCache()) return null;
  try {
    const cache = await caches.open(PAGES_CACHE);
    const key = `${location.origin}${location.pathname.replace(/\/$/, "") || "/"}`;
    const stamp = (await cache.match(key))?.headers.get(SYNCED_HEADER);
    const time = stamp ? new Date(stamp) : null;
    return time && !Number.isNaN(time.getTime()) ? time : null;
  } catch {
    return null;
  }
}

/** Signing out, or deleting, removes every saved page from this phone. Never throws. */
export async function clearOfflineCopies(): Promise<void> {
  if (!canCache()) return;
  await caches.delete(PAGES_CACHE).catch(() => undefined);
}

export function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator))
    return Promise.resolve(null);
  return navigator.serviceWorker.register(SW_URL, { scope: "/" }).catch(() => null);
}

/** Asks the service worker to save these pages for offline use, quietly, if there is one. */
export function saveForOffline(paths: string[]): void {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  void navigator.serviceWorker.ready.then((registration) =>
    registration.active?.postMessage({ type: "save-pages", paths }),
  );
}
