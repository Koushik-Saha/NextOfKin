// NextOfKin service worker. Small on purpose: read it top to bottom.
//
// What it caches (Step 19). Anything not in this table is never touched: the browser fetches it
// as if there were no service worker.
//
//   Static files: /_next/static/*, /icons/*, the manifests   cache first (network first in dev)
//   The dashboard (S06):   /dashboard                         network first, cached copy offline
//   The card (S08):        /dashboard/parents/<id>/card       network first, cached copy offline
//
//   Never: share links for strangers (/share/*, /share-ended), sign-in (/login, /invite,
//   /senior/*), every /api/* request (mutations, exports, signed file links), other sites (S3).
//
// Each saved page carries the time it was fetched (SYNCED_HEADER), for "Last synced …". The
// dashboard also asks for each card to be saved in the background ("save-pages" below).
//
// Step 13: miss alerts by push, at the bottom.

const STATIC_CACHE = "nok-static-v1";
const PAGES_CACHE = "nok-pages-v1";
const SYNCED_HEADER = "x-nok-synced-at";
const STATIC_LIMIT = 300;
// Registered with ?dev in development, where file names do not change when their contents do.
const DEV = new URL(self.location.href).searchParams.has("dev");

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const PAGES = [/^\/dashboard\/?$/, new RegExp(`^/dashboard/parents/${UUID}/card/?$`)];
const STATIC = [/^\/_next\/static\//, /^\/icons\//, /^\/(manifest|senior)\.webmanifest$/];

/** Which strategy a request gets: "static", "page", or null for hands off. */
function strategyFor(request) {
  if (request.method !== "GET") return null;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return null;
  if (STATIC.some((pattern) => pattern.test(url.pathname))) return "static";
  if (request.mode === "navigate" && PAGES.some((pattern) => pattern.test(url.pathname)))
    return "page";
  return null;
}

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  const keep = [STATIC_CACHE, PAGES_CACHE];
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) if (!keep.includes(name)) await caches.delete(name);
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const strategy = strategyFor(event.request);
  if (strategy === "static")
    event.respondWith(DEV ? networkFirstStatic(event.request) : cacheFirst(event.request));
  else if (strategy === "page") event.respondWith(networkFirstPage(event.request));
});

async function cacheFirst(request) {
  const cache = await caches.open(STATIC_CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok) await putStatic(cache, request, response.clone());
  return response;
}

async function networkFirstStatic(request) {
  const cache = await caches.open(STATIC_CACHE);
  try {
    const response = await fetch(request);
    if (response.ok) await putStatic(cache, request, response.clone());
    return response;
  } catch (error) {
    const hit = await cache.match(request);
    if (hit) return hit;
    throw error;
  }
}

/** Old builds' files pile up; the oldest go first. */
async function putStatic(cache, request, response) {
  await cache.put(request, response);
  const keys = await cache.keys();
  for (const old of keys.slice(0, Math.max(0, keys.length - STATIC_LIMIT))) await cache.delete(old);
}

/** One saved copy per page, whatever its query string. */
const pageKey = (request) => {
  const url = new URL(request.url);
  return `${url.origin}${url.pathname.replace(/\/$/, "") || "/"}`;
};

async function networkFirstPage(request) {
  const cache = await caches.open(PAGES_CACHE);
  const key = pageKey(request);
  let response;
  try {
    response = await fetch(request);
  } catch (error) {
    const hit = await cache.match(key);
    if (hit) return hit;
    throw error;
  }
  await keep(cache, key, response);
  return response;
}

/** Saves a good page with its fetch time, and forgets pages that are gone. */
async function keep(cache, key, response) {
  // Signed out: every saved page goes, so the next person on this phone sees none of them.
  if (response.redirected && new URL(response.url).pathname === "/login") {
    await caches.delete(PAGES_CACHE);
  } else if (response.ok && !response.redirected) {
    const headers = new Headers(response.headers);
    headers.set(SYNCED_HEADER, new Date().toISOString());
    const body = await response.clone().arrayBuffer();
    await cache.put(key, new Response(body, { status: 200, headers }));
  } else {
    // Gone or no longer allowed (a deleted parent, a removed member): forget the old copy.
    await cache.delete(key);
  }
}

// The dashboard asks for each card to be saved, so a card works offline even if it was never
// opened on this phone. At most once every few minutes per card.
const SAVE_FRESH_MS = 5 * 60_000;

self.addEventListener("message", (event) => {
  if (event.data?.type !== "save-pages" || !Array.isArray(event.data.paths)) return;
  const paths = event.data.paths.filter(
    (path) => typeof path === "string" && PAGES.some((pattern) => pattern.test(path)),
  );
  event.waitUntil(Promise.all(paths.map(savePage)));
});

async function savePage(path) {
  const cache = await caches.open(PAGES_CACHE);
  const key = `${self.location.origin}${path.replace(/\/$/, "")}`;
  const saved = Date.parse((await cache.match(key))?.headers.get(SYNCED_HEADER) ?? "");
  if (Date.now() - saved < SAVE_FRESH_MS) return;
  try {
    const response = await fetch(key, { credentials: "same-origin" });
    // Its files first: once the page is in the cache, it is ready to open offline.
    if (response.ok && !response.redirected) await saveAssets(await response.clone().text());
    await keep(cache, key, response);
  } catch {
    // Offline or flaky: the copy already saved, if any, stays.
  }
}

/** A page saved this way was never opened here, so its own scripts and styles are saved too. */
async function saveAssets(html) {
  const cache = await caches.open(STATIC_CACHE);
  const paths = new Set(html.match(/\/_next\/static\/[^"'\s)\\]+/g) ?? []);
  for (const path of paths) {
    const url = `${self.location.origin}${path.replace(/&amp;/g, "&")}`;
    if (await cache.match(url)) continue;
    const response = await fetch(url).catch(() => null);
    if (response?.ok) await putStatic(cache, url, response);
  }
}

// Step 13: miss alerts by push.

self.addEventListener("push", (event) => {
  let message;
  try {
    message = event.data ? event.data.json() : null;
  } catch {
    message = null;
  }
  if (!message) return;
  const actions = message.acknowledge
    ? [{ action: "acknowledge", title: "I’m handling this" }]
    : [];
  event.waitUntil(
    self.registration.showNotification(message.title, {
      body: message.body,
      tag: message.tag,
      requireInteraction: Boolean(message.acknowledge),
      data: { url: message.url, acknowledge: message.acknowledge ?? null },
      actions,
    }),
  );
});

/** Where a tap goes: a miss alert opens its alert page (S15); only this site's pages open. */
function tapTarget({ url, acknowledge } = {}) {
  const uuid = new RegExp(`^${UUID}$`);
  if (acknowledge && uuid.test(acknowledge.parentId) && uuid.test(acknowledge.checkinId))
    return `/dashboard/parents/${acknowledge.parentId}/alerts/${acknowledge.checkinId}`;
  try {
    const target = typeof url === "string" ? new URL(url, self.location.origin) : null;
    if (target?.origin === self.location.origin) return target.pathname + target.search;
  } catch {
    // Not a URL: the dashboard below.
  }
  return "/dashboard";
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data ?? {};
  const target = tapTarget(data);
  const work = async () => {
    // "I'm handling this" acknowledges right from the notification, then opens the alert.
    if (event.action === "acknowledge" && data.acknowledge) {
      await fetch(
        `/api/v1/parents/${data.acknowledge.parentId}/alerts/${data.acknowledge.checkinId}/acknowledge`,
        { method: "POST", credentials: "include" },
      ).catch(() => undefined);
    }
    // An open NextOfKin window is reused rather than opening another.
    const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const same = open.find((client) => new URL(client.url).pathname === target.split("?")[0]);
    if (same) return same.focus();
    await self.clients.openWindow(target);
  };
  event.waitUntil(work());
});
