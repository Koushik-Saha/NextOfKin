import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { OUTSIDE_PORT, SENTRY_INBOX, UMAMI_INBOX } from "./env";

/**
 * Step 20: a local stand-in for Sentry's ingest and for Umami (its script and its /api/send), so
 * the browser tests can read every byte the app sends out. Nothing reaches the real services.
 */

// What the real tracker does, minus the network smarts: window.umami.track, posting to /api/send.
const TRACKER = `(() => {
  const script = document.currentScript;
  const endpoint = new URL("api/send", script.src).href;
  const attrs = { ...script.dataset };
  const base = () => ({
    website: attrs.websiteId,
    hostname: location.hostname,
    url: location.pathname + location.search,
    title: document.title,
    referrer: document.referrer,
    language: navigator.language,
    screen: screen.width + "x" + screen.height,
  });
  const send = (payload) =>
    fetch(endpoint, { method: "POST", body: JSON.stringify({ type: "event", payload, attrs }) });
  window.umami = {
    track(a, b) {
      if (typeof a === "function") return send(a(base()));
      if (typeof a === "string") return send({ ...base(), name: a, data: b });
      return send(a ?? base());
    },
  };
  if (attrs.autoTrack !== "false") send(base());
})();`;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

export function startOutside() {
  for (const folder of [SENTRY_INBOX, UMAMI_INBOX]) mkdirSync(folder, { recursive: true });
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const url = new URL(request.url ?? "/", `http://127.0.0.1:${OUTSIDE_PORT}`);
      if (request.method === "OPTIONS") return response.writeHead(204, cors).end();
      if (request.method === "GET" && url.pathname === "/umami/script.js") {
        return response.writeHead(200, { ...cors, "Content-Type": "text/javascript" }).end(TRACKER);
      }
      let body = Buffer.concat(chunks);
      if (request.headers["content-encoding"] === "gzip") body = gunzipSync(body);
      const folder =
        url.pathname.startsWith("/api/") && url.pathname.endsWith("/envelope/")
          ? SENTRY_INBOX
          : url.pathname === "/umami/api/send"
            ? UMAMI_INBOX
            : null;
      if (!folder || request.method !== "POST") return response.writeHead(404, cors).end();
      const record = {
        // A browser sends an Origin; the app's server does not.
        from: request.headers.origin ? "browser" : "server",
        userAgent: request.headers["user-agent"] ?? null,
        body: body.toString("utf8"),
      };
      writeFileSync(
        path.join(folder, `${Date.now()}-${randomUUID()}.json`),
        JSON.stringify(record),
      );
      response.writeHead(200, { ...cors, "Content-Type": "application/json" }).end("{}");
    });
  });
  server.listen(OUTSIDE_PORT, "127.0.0.1");
  return server;
}
