import { vi } from "vitest";

/**
 * Step 20: turns Umami on for one test and records what the server would send it. Every other
 * request still goes through.
 */
export function recordUmami() {
  vi.stubEnv("UMAMI_SCRIPT_URL", "https://stats.example/script.js");
  vi.stubEnv("UMAMI_WEBSITE_ID", "site-1");
  const real = globalThis.fetch;
  const payloads: Record<string, unknown>[] = [];
  const spy = vi.spyOn(globalThis, "fetch").mockImplementation((url, init) => {
    if (!String(url).startsWith("https://stats.example/")) return real(url, init);
    payloads.push(JSON.parse(init!.body as string).payload);
    return Promise.resolve(new Response(null));
  });
  return {
    payloads,
    names: () => payloads.map((payload) => payload.name),
    stop: () => {
      vi.unstubAllEnvs();
      spy.mockRestore();
    },
  };
}
