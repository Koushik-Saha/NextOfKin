import type { ErrorEvent } from "@sentry/nextjs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { guarded, HttpError, routeOf } from "@/lib/auth/http";
import { errorKind, lastFour, log } from "@/lib/log";
import { sentryOptions } from "@/lib/observability/sentry-options";
import { scrubBreadcrumb, scrubEvent, scrubText, scrubUrl } from "@/lib/observability/scrub";

// Step 20: nothing about a person, nothing medical and no message text leaves in an error report
// or a log line. Ids do.

const { reportRouteError } = vi.hoisted(() => ({ reportRouteError: vi.fn() }));
vi.mock("@/lib/observability", () => ({ reportRouteError, setErrorUser: vi.fn() }));

const USER_ID = "4f1c2b9e-8d7a-4c3b-9e2f-1a2b3c4d5e6f";
const PARENT_ID = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
const SHARE_TOKEN = "Zx9Qm2LpVt7RkW4yHn8sBd3FgJ6cA1eU5oIiOuYtRe0";

/** What must never survive, wherever it was put. */
const SECRETS = [
  "Margaret",
  "Ellis",
  "margaret.ellis@example.com",
  "sarah@example.com",
  "Warfarin",
  "5 mg",
  "Penicillin",
  "anaphylaxis",
  "Type 2 diabetes",
  "Dementia",
  "DNR",
  "12 Elm Street",
  "Springfield",
  "+1 (213) 555-0106",
  "2135550106",
  "Blue Cross",
  "XGP-448812",
  "Dr. Patel",
  "1948-03-04",
  "I am OK, just tired",
  SHARE_TOKEN,
  "nextofkin_session",
  "s3cr3t-cookie-value",
  "AKIAEXAMPLEKEY",
];

/** A browser error from the card editor, with Margaret's details everywhere Sentry looks. */
function medicalEvent(): ErrorEvent {
  return {
    type: undefined,
    event_id: "0123456789abcdef0123456789abcdef",
    level: "error",
    platform: "javascript",
    server_name: "Margarets-MacBook-Air.local",
    timestamp: 1_765_000_000,
    environment: "production",
    release: "abc123",
    transaction: `GET /share/${SHARE_TOKEN}`,
    message: 'Could not save "Warfarin 5 mg" for margaret.ellis@example.com',
    exception: {
      values: [
        {
          type: "DatabaseError",
          value:
            'duplicate key value violates unique constraint "allergies_name" Key (allergen)=(Penicillin) for "Margaret Ellis" call +1 (213) 555-0106',
          mechanism: { type: "onunhandledrejection", handled: false, data: { note: "DNR" } },
          stacktrace: {
            frames: [
              {
                filename: `http://localhost:3000/share/${SHARE_TOKEN}?name=Margaret`,
                function: "saveMedication",
                lineno: 42,
                colno: 7,
                in_app: true,
                context_line: "await save(row);",
                vars: { row: { medication: "Warfarin", dose: "5 mg", fullName: "Margaret Ellis" } },
              },
            ],
          },
        },
      ],
    },
    request: {
      method: "POST",
      url: `http://localhost:3000/dashboard/parents/${PARENT_ID}/medications?name=Margaret+Ellis&dob=1948-03-04`,
      query_string: "name=Margaret+Ellis&dob=1948-03-04",
      data: { name: "Warfarin", dose: "5 mg", instructions: "with food", conditions: "Dementia" },
      cookies: { nextofkin_session: "s3cr3t-cookie-value" },
      headers: {
        "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X)",
        Cookie: "nextofkin_session=s3cr3t-cookie-value",
        Authorization: "Bearer AKIAEXAMPLEKEY",
        Referer: `http://localhost:3000/share/${SHARE_TOKEN}`,
        "X-Patient": "Margaret Ellis",
      },
      env: { REMOTE_ADDR: "203.0.113.9" },
    },
    user: {
      id: USER_ID,
      email: "sarah@example.com",
      username: "Sarah",
      ip_address: "203.0.113.9",
      name: "Sarah Ellis",
    } as ErrorEvent["user"],
    tags: {
      route: "/api/v1/parents/[id]/medications",
      parentId: PARENT_ID,
      email: "sarah@example.com",
    },
    extra: {
      medication: { name: "Warfarin", dose: "5 mg" },
      allergies: ["Penicillin", "anaphylaxis"],
      parent: { fullName: "Margaret Ellis", homeAddress: "12 Elm Street, Springfield" },
      count: 3,
      label: "Type 2 diabetes for Margaret",
    },
    contexts: {
      os: { name: "iOS", version: "18.1" },
      browser: { name: "Mobile Safari", version: "18.1" },
      trace: { trace_id: "a".repeat(32), span_id: "b".repeat(16), data: { name: "Margaret" } },
      culture: { timezone: "America/Denver", locale: "en-US" },
      insurance: { provider: "Blue Cross", memberId: "XGP-448812" },
      doctor: { name: "Dr. Patel" },
      response: {
        status_code: 500,
        headers: { "set-cookie": "nextofkin_session=s3cr3t-cookie-value" },
      },
      nextjs: { route_path: "/share/[token]", router_kind: "App Router", request_body: "DNR" },
    },
    breadcrumbs: [
      { category: "console", message: "saving Warfarin 5 mg for Margaret", timestamp: 1 },
      { category: "ui.click", message: 'button[aria-label="Delete Penicillin"]', timestamp: 2 },
      { category: "ui.input", message: "input[name=fullName]", timestamp: 3 },
      {
        category: "fetch",
        type: "http",
        timestamp: 4,
        data: {
          method: "POST",
          status_code: 500,
          url: `/api/v1/parents/${PARENT_ID}/medications?q=Warfarin`,
          request_body: "Warfarin",
        },
        message: "Warfarin",
      },
      {
        category: "navigation",
        timestamp: 5,
        data: {
          from: `/share/${SHARE_TOKEN}`,
          to: "/login?next=%2Fdashboard&email=sarah@example.com",
        },
      },
      {
        category: "custom",
        message: "Dr. Patel at 12 Elm Street",
        data: { note: "I am OK, just tired" },
        timestamp: 6,
      },
    ],
  };
}

describe("Sentry's beforeSend", () => {
  it("lets no name, medical detail, contact, secret or message text through, anywhere", () => {
    const sent = JSON.stringify(scrubEvent(medicalEvent()));
    for (const secret of SECRETS) expect(sent, secret).not.toContain(secret);
    // Nothing that is not on the allowlist, whatever its name.
    expect(sent).not.toMatch(/query_string|cookies|"data":\{"name|vars|ip_address|username|REMOTE/);
  });

  it("keeps what a developer needs: ids, the route, the error's kind and place, the device", () => {
    const event = scrubEvent(medicalEvent());
    expect(event.user).toEqual({ id: USER_ID });
    expect(event.tags).toEqual({ route: "/api/v1/parents/[id]/medications", parentId: PARENT_ID });
    expect(event.request).toEqual({
      method: "POST",
      url: `http://localhost:3000/dashboard/parents/${PARENT_ID}/medications`,
      headers: { "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X)" },
    });
    expect(event.transaction).toBe("GET /share/[token]");
    const [error] = event.exception!.values!;
    expect(error.type).toBe("DatabaseError");
    expect(error.value).toBe(
      'duplicate key value violates unique constraint "[redacted]" Key (allergen)=([redacted]) for "[redacted]" call [phone]',
    );
    expect(error.mechanism).toEqual({ type: "onunhandledrejection", handled: false });
    expect(error.stacktrace!.frames![0]).toEqual({
      filename: "http://localhost:3000/share/[token]",
      function: "saveMedication",
      lineno: 42,
      colno: 7,
      in_app: true,
      context_line: "await save(row);",
    });
    expect(event.contexts).toEqual({
      os: { name: "iOS", version: "18.1" },
      browser: { name: "Mobile Safari", version: "18.1" },
      trace: { trace_id: "a".repeat(32), span_id: "b".repeat(16) },
      nextjs: { route_path: "/share/[token]", router_kind: "App Router" },
      response: { status_code: 500 },
    });
    expect(event).not.toHaveProperty("extra");
    expect(event.breadcrumbs).toEqual([
      {
        category: "fetch",
        type: "http",
        timestamp: 4,
        data: { method: "POST", status_code: 500, url: `/api/v1/parents/${PARENT_ID}/medications` },
      },
      { category: "navigation", timestamp: 5, data: { from: "/share/[token]", to: "/login" } },
      { category: "custom", timestamp: 6 },
    ]);
  });

  it("is what every SDK uses, with no default PII, no tracing and no DSN meaning off", () => {
    const off = sentryOptions(undefined);
    expect(off.enabled).toBe(false);
    const on = sentryOptions("https://key@o0.ingest.sentry.io/1");
    expect(on).toMatchObject({ enabled: true, sendDefaultPii: false });
    expect(on.beforeSend).toBe(scrubEvent);
    expect(on.beforeBreadcrumb).toBe(scrubBreadcrumb);
    expect(on.beforeSendTransaction()).toBeNull();
    // Step 24: so the SDK honours beforeSendTransaction instead of streaming spans past it.
    expect(on.traceLifecycle).toBe("static");
    expect(on).not.toHaveProperty("tracesSampleRate");
  });
});

describe("scrubbing helpers", () => {
  it.each([
    [`https://app.test/share/${SHARE_TOKEN}`, "https://app.test/share/[token]"],
    ["/invite/abc?x=1#y", "/invite/[token]"],
    [`/senior/t/${SHARE_TOKEN}/open`, "/senior/t/[token]/open"],
    [`/dashboard/parents/${PARENT_ID}/card`, `/dashboard/parents/${PARENT_ID}/card`],
    ["/api/v1/auth/verify?token=abc&next=/x", "/api/v1/auth/verify"],
    ["/u/sarah@example.com", "/u/[email]"],
  ])("URL %s → %s", (raw, clean) => expect(scrubUrl(raw)).toBe(clean));

  it("text: quotes, emails, phones and tokens go; ids, dates and plain words stay", () => {
    expect(
      scrubText(
        `Parent ${PARENT_ID} at 2026-12-06T10:00:00Z: "Warfarin" for sarah@example.com, +12135550106, token ${SHARE_TOKEN} (reading 'x')`,
      ),
    ).toBe(
      `Parent ${PARENT_ID} at 2026-12-06T10:00:00Z: "[redacted]" for [email], [phone], token [token] (reading 'x')`,
    );
  });

  it("breadcrumbs: console lines and clicks are not kept at all", () => {
    expect(scrubBreadcrumb({ category: "console", message: "Warfarin" })).toBeNull();
    expect(scrubBreadcrumb({ category: "ui.click", message: "Delete Penicillin" })).toBeNull();
  });
});

describe("route handler wrapper", () => {
  let lines: string[];
  beforeEach(() => {
    lines = [];
    vi.spyOn(console, "error").mockImplementation((line: string) => void lines.push(line));
    reportRouteError.mockReset();
  });
  afterEach(() => vi.restoreAllMocks());

  const context = (params: Record<string, string>) => ({ params: Promise.resolve(params) });

  it("reports a 500 with the route and parent id, and logs ids only", async () => {
    const failing = guarded(async (...args: [Request, unknown]) => {
      void args;
      throw new Error('insert failed: "Warfarin 5 mg" for Margaret Ellis');
    });
    const medicationId = "11111111-2222-4333-8444-555555555555";
    const response = await failing(
      new Request(`http://localhost/api/v1/parents/${PARENT_ID}/medications/${medicationId}`, {
        method: "PATCH",
        body: JSON.stringify({ name: "Warfarin" }),
      }),
      context({ id: PARENT_ID, medicationId }),
    );
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "server" });
    expect(reportRouteError).toHaveBeenCalledOnce();
    expect(reportRouteError.mock.calls[0][1]).toEqual({
      route: "/api/v1/parents/[id]/medications/[medicationId]",
      parentId: PARENT_ID,
    });
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0])).toMatchObject({
      level: "error",
      event: "request_failed",
      route: "/api/v1/parents/[id]/medications/[medicationId]",
      parentId: PARENT_ID,
      error: "Error",
    });
    expect(lines[0]).not.toMatch(/Warfarin|Margaret/);
  });

  it("never puts a token in the route: it becomes its parameter's name", async () => {
    expect(
      await routeOf([
        new Request(`http://localhost/api/v1/share/${SHARE_TOKEN}`),
        context({ token: SHARE_TOKEN }),
      ]),
    ).toEqual({ route: "/api/v1/share/[token]", parentId: null });
    // An id that is not a parent's is not reported as one.
    expect(
      await routeOf([
        new Request(`http://localhost/api/v1/share-links/${PARENT_ID}`),
        context({ linkId: PARENT_ID }),
      ]),
    ).toEqual({ route: "/api/v1/share-links/[linkId]", parentId: null });
  });

  it("401, 403 and 422 are answers, not errors: nothing is reported", async () => {
    const response = await guarded(async () => {
      throw new HttpError(403);
    })();
    expect(response.status).toBe(403);
    expect(reportRouteError).not.toHaveBeenCalled();
    expect(lines).toHaveLength(0);
  });
});

describe("structured logs", () => {
  afterEach(() => vi.restoreAllMocks());

  it("one JSON line; personal-looking fields dropped, text scrubbed", () => {
    const out = vi.spyOn(console, "log").mockImplementation(() => {});
    log.info("twilio_sms", {
      from_last4: "0106",
      parentId: PARENT_ID,
      body: "OK took my Warfarin",
      fullName: "Margaret Ellis",
      phone: "+12135550106",
      outcome: 'thanks "Margaret"',
      count: 2,
      event: "overwritten?",
      level: "error",
    });
    const line = JSON.parse(out.mock.calls[0][0] as string) as Record<string, unknown>;
    expect(line).toEqual({
      time: expect.any(String),
      level: "info",
      event: "twilio_sms",
      from_last4: "0106",
      parentId: PARENT_ID,
      outcome: 'thanks "[redacted]"',
      count: 2,
    });
  });

  it("phone numbers shrink to their last four digits; errors to their kind", () => {
    expect(lastFour("+1 (213) 555-0106")).toBe("0106");
    expect(lastFour("12")).toBeNull();
    expect(errorKind(new TypeError("Margaret"))).toBe("TypeError");
  });
});
