import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import sharp from "sharp";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PAGES_CACHE, SYNCED_HEADER } from "@/components/pwa/offline-copies";

// Step 19: the manifests, the icons, and the service worker's caching table.

const root = path.resolve(__dirname, "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");
const token = (name: string) =>
  new RegExp(`--color-${name}:\\s*(#[0-9A-Fa-f]{6})`).exec(read("src/app/globals.css"))![1];

type Manifest = {
  id: string;
  name: string;
  short_name: string;
  start_url: string;
  scope: string;
  display: string;
  theme_color: string;
  background_color: string;
  icons: { src: string; sizes: string; type: string; purpose: string }[];
};

/** Width and height from a PNG's header. */
function pngSize(file: string): [number, number] {
  const bytes = readFileSync(path.join(root, "public", file));
  expect(bytes.subarray(1, 4).toString()).toBe("PNG");
  return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
}

const manifests: [string, string, string][] = [
  // file, the page its icon opens, that page's source
  ["manifest.webmanifest", "/dashboard", "src/app/(child)/dashboard/page.tsx"],
  ["senior.webmanifest", "/senior/checkin", "src/app/senior/checkin/page.tsx"],
];

describe.each(manifests)("public/%s", (file, start, page) => {
  const manifest = JSON.parse(read(`public/${file}`)) as Manifest;

  it("has every field an install needs, in the token colors", () => {
    expect(manifest).toMatchObject({
      name: "NextOfKin",
      short_name: "NextOfKin",
      display: "standalone",
      start_url: start,
      theme_color: token("primary"),
      background_color: token("bg"),
    });
    expect(manifest.start_url.startsWith(manifest.scope)).toBe(true);
    expect(existsSync(path.join(root, page))).toBe(true);
  });

  it("has 192 and 512 icons and a maskable one, each the size it claims", () => {
    const has = (sizes: string, purpose: string) =>
      manifest.icons.some((icon) => icon.sizes === sizes && icon.purpose === purpose);
    expect(has("192x192", "any")).toBe(true);
    expect(has("512x512", "any")).toBe(true);
    expect(has("512x512", "maskable")).toBe(true);
    for (const icon of manifest.icons) {
      expect(icon.type).toBe("image/png");
      const [w, h] = icon.sizes.split("x").map(Number);
      expect(pngSize(icon.src), icon.src).toEqual([w, h]);
    }
  });
});

it("the two apps are separate: the senior's stays within /senior/", () => {
  const family = JSON.parse(read("public/manifest.webmanifest")) as Manifest;
  const senior = JSON.parse(read("public/senior.webmanifest")) as Manifest;
  expect(senior.scope).toBe("/senior/");
  expect(senior.id).not.toBe(family.id);
});

it("maskable and Apple icons fill the square; the heart sits in the safe zone", async () => {
  expect(pngSize("icons/apple-touch-icon.png")).toEqual([180, 180]);
  for (const file of ["icons/maskable-512.png", "icons/apple-touch-icon.png"]) {
    const { data, info } = await sharp(path.join(root, "public", file))
      .raw()
      .toBuffer({ resolveWithObject: true });
    const at = (x: number, y: number) =>
      data.subarray((y * info.width + x) * 4, (y * info.width + x) * 4 + 4);
    const brand = token("primary-dark");
    const hex = (px: Buffer) =>
      `#${[...px.subarray(0, 3)].map((v) => v.toString(16).padStart(2, "0")).join("")}`.toUpperCase();
    // Corners: the brand color, opaque (a phone paints transparency black).
    expect(hex(at(0, 0))).toBe(brand.toUpperCase());
    expect(at(0, 0)[3]).toBe(255);
    // The middle: the white heart.
    expect(hex(at(info.width / 2, info.height / 2))).toBe("#FFFFFF");
  }
  // Maskable: nothing but brand color outside the central 80% circle.
  const { data, info } = await sharp(path.join(root, "public/icons/maskable-512.png"))
    .raw()
    .toBuffer({ resolveWithObject: true });
  const c = info.width / 2;
  for (let y = 0; y < info.height; y += 4)
    for (let x = 0; x < info.width; x += 4)
      if (Math.hypot(x - c, y - c) > c * 0.8)
        expect(data[(y * info.width + x) * 4 + 1]).toBeLessThan(128);
});

// The service worker, run as the browser would: its own file, in a sandbox with fake caches.

class FakeCache {
  entries = new Map<string, Response>();
  private key = (request: string | { url: string }) =>
    typeof request === "string" ? request : request.url;
  async match(request: string | { url: string }) {
    return this.entries.get(this.key(request))?.clone();
  }
  async put(request: string | { url: string }, response: Response) {
    this.entries.delete(this.key(request));
    this.entries.set(this.key(request), response);
  }
  async delete(request: string | { url: string }) {
    return this.entries.delete(this.key(request));
  }
  async keys() {
    return [...this.entries.keys()].map((url) => ({ url }));
  }
}

const ORIGIN = "https://nextofkin.example";
const ID = "8f14e45f-ceea-467a-9b1e-4c1c8a3b2d10";
const CHECKIN = "1c2d3e4f-5a6b-4c7d-8e9f-a0b1c2d3e4f5";
const CARD = `/dashboard/parents/${ID}/card`;

function response(
  body: string,
  { status = 200, redirectedTo }: { status?: number; redirectedTo?: string } = {},
) {
  const made = new Response(body, { status, headers: { "content-type": "text/html" } });
  if (redirectedTo) {
    Object.defineProperty(made, "redirected", { value: true });
    Object.defineProperty(made, "url", { value: `${ORIGIN}${redirectedTo}` });
  }
  return made;
}

function worker({ dev = false } = {}) {
  const stores = new Map<string, FakeCache>();
  const listeners = new Map<string, (event: unknown) => void>();
  const windows: { url: string; focus: ReturnType<typeof vi.fn> }[] = [];
  const net = vi.fn<(input: string | { url: string }, init?: RequestInit) => Promise<Response>>();
  const shown = vi.fn();
  const opened = vi.fn();
  const caches = {
    open: async (name: string) => {
      if (!stores.has(name)) stores.set(name, new FakeCache());
      return stores.get(name)!;
    },
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
  };
  const self = {
    location: new URL(`${ORIGIN}/sw.js${dev ? "?dev" : ""}`),
    addEventListener: (type: string, listener: (event: unknown) => void) =>
      listeners.set(type, listener),
    skipWaiting: vi.fn(),
    registration: { showNotification: shown },
    clients: {
      claim: vi.fn(),
      openWindow: opened,
      matchAll: async () => windows,
    },
  };
  const sandbox = vm.createContext({
    self,
    caches,
    fetch: net,
    URL,
    Headers,
    Response,
    Date,
    Set,
    Promise,
    Array,
    Math,
  });
  vm.runInContext(read("public/sw.js"), sandbox);

  /** A request as the page sends it; `mode: navigate` is a page load. */
  function request(url: string, { method = "GET", mode = "cors" } = {}) {
    return { url: url.startsWith("http") ? url : `${ORIGIN}${url}`, method, mode };
  }
  /** Fires a fetch: the worker's answer, or null if it keeps its hands off. */
  async function fetchEvent(url: string, init?: { method?: string; mode?: string }) {
    const box: { answer: Promise<Response> | null } = { answer: null };
    listeners.get("fetch")!({
      request: request(url, init),
      respondWith: (promise: Promise<Response>) => (box.answer = promise),
    });
    return box.answer;
  }
  async function fire(type: string, event: Record<string, unknown>) {
    const work: Promise<unknown>[] = [];
    listeners.get(type)!({
      ...event,
      waitUntil: (promise: Promise<unknown>) => work.push(promise),
    });
    await Promise.all(work);
  }
  const pages = () => caches.open("nok-pages-v1");
  const statics = () => caches.open("nok-static-v1");
  return { sandbox, fetchEvent, fire, net, stores, pages, statics, shown, opened, windows };
}

describe("public/sw.js", () => {
  let sw: ReturnType<typeof worker>;
  beforeEach(() => {
    sw = worker();
  });

  it("uses the same cache and header names as the pages", () => {
    const source = read("public/sw.js");
    expect(source).toContain(`const PAGES_CACHE = "${PAGES_CACHE}";`);
    expect(source).toContain(`const SYNCED_HEADER = "${SYNCED_HEADER}";`);
  });

  it("follows the caching table, and leaves everything else alone", () => {
    const strategyFor = sw.sandbox.strategyFor as (request: unknown) => string | null;
    const at = (url: string, init: { method?: string; mode?: string } = {}) =>
      strategyFor({
        url: url.startsWith("http") ? url : `${ORIGIN}${url}`,
        method: init.method ?? "GET",
        mode: init.mode ?? "cors",
      });
    const table: [string, { method?: string; mode?: string }, string | null][] = [
      ["/_next/static/chunks/app-1a2b.js", {}, "static"],
      ["/_next/static/media/public-sans.woff2", {}, "static"],
      ["/icons/icon-192.png", {}, "static"],
      ["/manifest.webmanifest", {}, "static"],
      ["/senior.webmanifest", {}, "static"],
      ["/dashboard", { mode: "navigate" }, "page"],
      [CARD, { mode: "navigate" }, "page"],
      // Never:
      [CARD, {}, null], // the router's data request, not a page load
      [`${CARD}/edit`, { mode: "navigate" }, null],
      [`/dashboard/parents/${ID}/medications`, { mode: "navigate" }, null],
      ["/dashboard/parents/not-an-id/card", { mode: "navigate" }, null],
      ["/share/abc123", { mode: "navigate" }, null],
      ["/share-ended", { mode: "navigate" }, null],
      ["/login", { mode: "navigate" }, null],
      ["/invite/abc123", { mode: "navigate" }, null],
      ["/senior/checkin", { mode: "navigate" }, null],
      ["/senior/t/abc123", { mode: "navigate" }, null],
      ["/", { mode: "navigate" }, null],
      ["/privacy", { mode: "navigate" }, null],
      [`/api/v1/parents/${ID}`, {}, null],
      [`/api/v1/parents/${ID}/export.pdf`, { mode: "navigate" }, null],
      ["/api/v1/auth/magic-link", { method: "POST" }, null],
      [`/api/v1/parents/${ID}`, { method: "PATCH" }, null],
      ["/dashboard", { method: "POST", mode: "navigate" }, null],
      ["/api/dev/storage/parents/x/photo.jpg", {}, null],
      ["https://nok-files.s3.amazonaws.com/parents/x.jpg?X-Amz-Signature=abc", {}, null],
      ["https://other.example/_next/static/chunks/app.js", {}, null],
    ];
    for (const [url, init, expected] of table)
      expect(at(url, init), `${url} ${JSON.stringify(init)}`).toBe(expected);
  });

  it("hands-off requests are never answered by the worker", async () => {
    expect(await sw.fetchEvent("/share/abc123", { mode: "navigate" })).toBeNull();
    expect(await sw.fetchEvent(`/api/v1/parents/${ID}`, { method: "PATCH" })).toBeNull();
    expect(sw.net).not.toHaveBeenCalled();
  });

  it("pages: the network first, saved with the time it was fetched", async () => {
    sw.net.mockResolvedValueOnce(response("<p>Card v1</p>"));
    const answer = await sw.fetchEvent(CARD, { mode: "navigate" });
    expect(await (await answer!).text()).toBe("<p>Card v1</p>");
    const saved = await (await sw.pages()).match(`${ORIGIN}${CARD}`);
    expect(await saved!.text()).toBe("<p>Card v1</p>");
    const stamp = Date.parse(saved!.headers.get(SYNCED_HEADER)!);
    expect(Date.now() - stamp).toBeLessThan(5000);

    // Online again later: the fresh page wins, and replaces the copy.
    sw.net.mockResolvedValueOnce(response("<p>Card v2</p>"));
    expect(
      await (await (await sw.fetchEvent(`${CARD}?from=alert`, { mode: "navigate" }))!).text(),
    ).toBe("<p>Card v2</p>");
    expect(await (await (await sw.pages()).match(`${ORIGIN}${CARD}`))!.text()).toBe(
      "<p>Card v2</p>",
    );
  });

  it("pages: offline, the saved copy; with none, the browser's own offline page", async () => {
    sw.net.mockResolvedValueOnce(response("<p>Card</p>"));
    await (await sw.fetchEvent(CARD, { mode: "navigate" }))!;
    sw.net.mockRejectedValue(new TypeError("Failed to fetch"));
    const offline = await (await sw.fetchEvent(CARD, { mode: "navigate" }))!;
    expect(await offline.text()).toBe("<p>Card</p>");
    expect(offline.headers.get(SYNCED_HEADER)).toBeTruthy();
    await expect(sw.fetchEvent("/dashboard", { mode: "navigate" }).then((a) => a!)).rejects.toThrow(
      "Failed to fetch",
    );
  });

  it("pages: signed out, every saved page goes; a page that is gone is forgotten", async () => {
    sw.net
      .mockResolvedValueOnce(response("<p>Card</p>"))
      .mockResolvedValueOnce(response("<p>Home</p>"));
    await (await sw.fetchEvent(CARD, { mode: "navigate" }))!;
    await (await sw.fetchEvent("/dashboard", { mode: "navigate" }))!;
    expect(await (await sw.pages()).keys()).toHaveLength(2);

    sw.net.mockResolvedValueOnce(response("gone", { status: 404 }));
    await (await sw.fetchEvent(CARD, { mode: "navigate" }))!;
    expect((await (await sw.pages()).keys()).map((k) => k.url)).toEqual([`${ORIGIN}/dashboard`]);

    sw.net.mockResolvedValueOnce(
      response("<form>Sign in</form>", { redirectedTo: "/login?next=/dashboard" }),
    );
    await (await sw.fetchEvent("/dashboard", { mode: "navigate" }))!;
    expect(sw.stores.has("nok-pages-v1")).toBe(false);
  });

  it("static files: from the cache once saved; in development, the network first", async () => {
    const chunk = "/_next/static/chunks/app-1a2b.js";
    sw.net.mockImplementation(async () => new Response("code"));
    await (await sw.fetchEvent(chunk))!;
    await (await sw.fetchEvent(chunk))!;
    expect(sw.net).toHaveBeenCalledTimes(1);

    const dev = worker({ dev: true });
    dev.net.mockImplementation(async () => new Response("code"));
    await (await dev.fetchEvent(chunk))!;
    await (await dev.fetchEvent(chunk))!;
    expect(dev.net).toHaveBeenCalledTimes(2);
    dev.net.mockRejectedValue(new TypeError("Failed to fetch"));
    expect(await (await (await dev.fetchEvent(chunk))!).text()).toBe("code");
  });

  it("static files: old builds' files are dropped, oldest first, past 300", async () => {
    sw.net.mockImplementation(async () => new Response("code"));
    for (let i = 0; i < 305; i += 1) await (await sw.fetchEvent(`/_next/static/chunks/${i}.js`))!;
    const keys = (await (await sw.statics()).keys()).map((k) => k.url);
    expect(keys).toHaveLength(300);
    expect(keys[0]).toBe(`${ORIGIN}/_next/static/chunks/5.js`);
  });

  it("the dashboard's save request: only allowed pages, with their files, at most every 5 minutes", async () => {
    sw.net.mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.url;
      if (url.endsWith(CARD))
        return response(
          '<script src="/_next/static/chunks/card-9f.js"></script><link href="/_next/static/css/app-1.css">',
        );
      return new Response("asset");
    });
    await sw.fire("message", {
      data: {
        type: "save-pages",
        paths: [CARD, `/dashboard/parents/${ID}/medications`, "/share/x", 7],
      },
    });
    expect(sw.net.mock.calls.map(([input]) => String(input))).toEqual([
      `${ORIGIN}${CARD}`,
      `${ORIGIN}/_next/static/chunks/card-9f.js`,
      `${ORIGIN}/_next/static/css/app-1.css`,
    ]);
    expect((await (await sw.pages()).keys()).map((k) => k.url)).toEqual([`${ORIGIN}${CARD}`]);
    expect(await (await sw.statics()).keys()).toHaveLength(2);
    // The page goes in with credentials, as the signed-in person.
    expect(sw.net.mock.calls[0][1]).toEqual({ credentials: "same-origin" });

    // Asked again straight away: already fresh, nothing fetched.
    await sw.fire("message", { data: { type: "save-pages", paths: [CARD] } });
    expect(sw.net).toHaveBeenCalledTimes(3);
    // Offline: the saved copy stays.
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 6 * 60_000);
    sw.net.mockRejectedValue(new TypeError("Failed to fetch"));
    await sw.fire("message", { data: { type: "save-pages", paths: [CARD] } });
    vi.restoreAllMocks();
    expect(await (await sw.pages()).keys()).toHaveLength(1);
  });

  it("activating drops caches from older versions", async () => {
    await (await sw.pages()).put(`${ORIGIN}/dashboard`, new Response("x"));
    sw.stores.set("nok-pages-v0", new FakeCache());
    await sw.fire("activate", {});
    expect([...sw.stores.keys()]).toEqual(["nok-pages-v1"]);
  });

  it("push: shows the alert, with “I’m handling this” for a miss", async () => {
    const acknowledge = { parentId: ID, checkinId: CHECKIN };
    const message = {
      title: "No check-in",
      body: "Margaret",
      url: `${ORIGIN}/x`,
      tag: "miss",
      acknowledge,
    };
    await sw.fire("push", { data: { json: () => message } });
    expect(sw.shown).toHaveBeenCalledWith(
      "No check-in",
      expect.objectContaining({
        requireInteraction: true,
        actions: [{ action: "acknowledge", title: "I’m handling this" }],
      }),
    );
  });

  it("a tap opens S15 for a miss alert, reuses an open window, and never opens another site", async () => {
    const tap = (data: unknown, action = "") =>
      sw.fire("notificationclick", { action, notification: { close: vi.fn(), data } });
    const s15 = `/dashboard/parents/${ID}/alerts/${CHECKIN}`;

    await tap({ url: "https://evil.example/", acknowledge: { parentId: ID, checkinId: CHECKIN } });
    expect(sw.opened).toHaveBeenLastCalledWith(s15);

    await tap({ url: `${ORIGIN}/dashboard/parents/${ID}/family` });
    expect(sw.opened).toHaveBeenLastCalledWith(`/dashboard/parents/${ID}/family`);
    await tap({ url: "https://evil.example/phish" });
    expect(sw.opened).toHaveBeenLastCalledWith("/dashboard");
    await tap({ acknowledge: { parentId: "../../x", checkinId: CHECKIN } });
    expect(sw.opened).toHaveBeenLastCalledWith("/dashboard");

    const focus = vi.fn();
    sw.windows.push({ url: `${ORIGIN}${s15}`, focus });
    sw.net.mockResolvedValue(new Response(null, { status: 204 }));
    sw.opened.mockClear();
    await tap({ acknowledge: { parentId: ID, checkinId: CHECKIN } }, "acknowledge");
    expect(sw.net).toHaveBeenCalledWith(`/api/v1/parents/${ID}/alerts/${CHECKIN}/acknowledge`, {
      method: "POST",
      credentials: "include",
    });
    expect(focus).toHaveBeenCalled();
    expect(sw.opened).not.toHaveBeenCalled();
  });
});
