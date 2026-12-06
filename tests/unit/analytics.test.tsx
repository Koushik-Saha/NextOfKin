import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Umami } from "@/components/analytics/Umami";
import { track, umamiRequest } from "@/lib/analytics";
import { ANALYTICS_EVENTS } from "@/lib/analytics/events";
import { analyticsPath, isTrackedPath } from "@/lib/analytics/paths";

// Step 20: Umami on public and family pages only, never on a senior's page or a shared card, and
// events that carry a name and nothing else.

const { pathname } = vi.hoisted(() => ({ pathname: { current: "/" } }));
vi.mock("next/navigation", () => ({ usePathname: () => pathname.current }));

const ID = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
const TOKEN = "Zx9Qm2LpVt7RkW4yHn8sBd3FgJ6cA1eU5oIiOuYtRe0";

const TRACKED = [
  "/",
  "/privacy",
  "/login",
  `/invite/${TOKEN}`,
  "/dashboard",
  `/dashboard/parents/${ID}/card`,
  "/dashboard/parents/new/1",
  "/dashboard/settings",
];
const NEVER = [
  `/share/${TOKEN}`,
  "/share-ended",
  "/senior/checkin",
  "/senior/start",
  "/senior/code",
  "/senior/who-can-see",
  `/senior/t/${TOKEN}`,
  `/senior/d/${TOKEN}`,
  "/api/v1/me",
  "/dev/ui",
  "/somewhere-new",
];

describe("where Umami runs", () => {
  it.each(TRACKED)("tracked: %s", (page) => expect(isTrackedPath(page)).toBe(true));
  it.each(NEVER)("never: %s", (page) => expect(isTrackedPath(page)).toBe(false));

  it("pages are sent as patterns: ids and invite tokens replaced", () => {
    expect(analyticsPath(`/dashboard/parents/${ID}/card`)).toBe("/dashboard/parents/[id]/card");
    expect(analyticsPath(`/invite/${TOKEN}`)).toBe("/invite/[token]");
    expect(analyticsPath("/dashboard/parents/new/2")).toBe("/dashboard/parents/new/2");
  });
});

describe("the Umami tag (static: what the server draws)", () => {
  const draw = (page: string) => {
    pathname.current = page;
    return renderToString(<Umami src="https://stats.example/script.js" websiteId="site-1" />);
  };

  it.each(TRACKED)("is on %s, with its own page tracking off and Do Not Track on", (page) => {
    const html = draw(page);
    expect(html).toContain('src="https://stats.example/script.js"');
    expect(html).toContain('data-website-id="site-1"');
    expect(html).toContain('data-auto-track="false"');
    expect(html).toContain('data-do-not-track="true"');
  });

  it.each(NEVER)("is absent from %s", (page) => {
    expect(draw(page)).toBe("");
  });

  it("is absent everywhere when Umami is not configured", () => {
    pathname.current = "/dashboard";
    expect(renderToString(<Umami />)).toBe("");
  });
});

describe("server events", () => {
  const sent: { url: string; init: RequestInit }[] = [];
  beforeEach(() => {
    sent.length = 0;
    vi.stubEnv("UMAMI_SCRIPT_URL", "https://stats.example/umami/script.js");
    vi.stubEnv("UMAMI_WEBSITE_ID", "site-1");
    vi.stubEnv("APP_URL", "https://nextofkin.example");
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      sent.push({ url: String(url), init: init! });
      return new Response(null, { status: 200 });
    });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("go where the tracker would send them, with the name and only the allowed data", async () => {
    track("checkin_responded", { method: "sms" });
    track("card_shared");
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[0].url).toBe("https://stats.example/umami/api/send");
    expect(JSON.parse(sent[0].init.body as string)).toEqual({
      type: "event",
      payload: {
        website: "site-1",
        hostname: "nextofkin.example",
        url: "/",
        name: "checkin_responded",
        data: { method: "sms" },
      },
    });
    expect(JSON.parse(sent[1].init.body as string).payload).toEqual({
      website: "site-1",
      hostname: "nextofkin.example",
      url: "/",
      name: "card_shared",
    });
    // A plain agent: no device or person, and not one Umami drops as a bot.
    expect(new Headers(sent[0].init.headers).get("user-agent")).toMatch(/^Mozilla\/5\.0 /);
  });

  it("nothing is sent when Umami is not configured", async () => {
    vi.stubEnv("UMAMI_WEBSITE_ID", "");
    expect(umamiRequest("signup_completed")).toBeNull();
    track("signup_completed");
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(sent).toHaveLength(0);
  });

  it("a failed send is logged by name and never thrown", async () => {
    vi.mocked(fetch).mockRejectedValue(new TypeError("fetch failed"));
    const warn = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => track("alert_resolved")).not.toThrow();
    await vi.waitFor(() => expect(warn).toHaveBeenCalledOnce());
    expect(JSON.parse(warn.mock.calls[0][0] as string)).toMatchObject({
      level: "warn",
      event: "analytics_failed",
      analytics_event: "alert_resolved",
      error: "TypeError",
    });
  });
});

const DOC = path.join(process.cwd(), "docs/analytics-events.md");

// docs/ stays on this computer (it is never pushed), so this runs where the file is.
describe.skipIf(!existsSync(DOC))("docs/analytics-events.md", () => {
  it("lists exactly the events the code can send", () => {
    const listed = [...readFileSync(DOC, "utf8").matchAll(/^\| `([a-z_]+)` \|/gm)].map((m) => m[1]);
    expect(listed.sort()).toEqual([...ANALYTICS_EVENTS].sort());
  });
});
