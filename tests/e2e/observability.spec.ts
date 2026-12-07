import { createHash, randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { PORT, SENTRY_INBOX, UMAMI_INBOX } from "./env";
import { signIn, sql } from "./family";

// Step 20: what actually leaves the app, read from the local Sentry and Umami stand-ins
// (outside.ts). Ids may leave; names, medical details, contacts, message text and tokens never.

test.use({ viewport: { width: 390, height: 844 } });

/** Margaret's details, put where the app could leak them. None may appear in anything sent. */
const PRIVATE = [
  "Margaret",
  "Ellis",
  "margaret.ellis@example.com",
  "Warfarin",
  "Penicillin",
  "+12135550106",
  "nextofkin_session",
];

type Inbox = { from: "browser" | "server"; userAgent: string | null; body: string };
const inbox = (folder: string): Inbox[] =>
  existsSync(folder)
    ? readdirSync(folder)
        .sort()
        .map((file) => JSON.parse(readFileSync(path.join(folder, file), "utf8")) as Inbox)
    : [];

type SentryEvent = {
  tags?: Record<string, string>;
  user?: Record<string, unknown>;
  request?: Record<string, unknown>;
  exception?: { values: { type: string; value: string }[] };
};
/** Each error event, with the whole envelope it came in (the raw bytes Sentry would receive). */
const sentryEvents = () =>
  inbox(SENTRY_INBOX).flatMap(({ from, body }) => {
    const lines = body.split("\n");
    const events: { from: string; raw: string; event: SentryEvent }[] = [];
    for (let i = 1; i + 1 < lines.length; i += 2) {
      const item = JSON.parse(lines[i]) as { type?: string };
      if (item.type === "event") events.push({ from, raw: body, event: JSON.parse(lines[i + 1]) });
    }
    return events;
  });

type UmamiPayload = { url: string; title: string; referrer: string; name?: string; data?: object };
const umami = () =>
  inbox(UMAMI_INBOX).map(({ from, userAgent, body }) => ({
    from,
    userAgent,
    raw: body,
    ...(JSON.parse(body) as { payload: UmamiPayload; attrs?: Record<string, string> }),
  }));

/** Margaret, with an allergy and a contact, Sarah as her Admin. */
async function family(adminId: string) {
  const [parent] = await sql(
    `insert into parents (full_name, date_of_birth, primary_language, senior_timezone, card_updated_at)
     values ('Margaret Ellis', '1948-03-04', 'English', 'America/Denver', now()) returning id`,
  );
  const [circle] = await sql("insert into circles (parent_id) values ($1) returning id", [
    parent.id,
  ]);
  await sql(
    "insert into memberships (circle_id, user_id, role, status) values ($1, $2, 'admin', 'active')",
    [circle.id, adminId],
  );
  await sql(
    "insert into allergies (parent_id, allergen, severity) values ($1, 'Penicillin', 'severe')",
    [parent.id],
  );
  await sql(
    "insert into emergency_contacts (parent_id, name, relationship, phone, call_order) values ($1, 'Sarah', 'daughter', '+12135550106', 1)",
    [parent.id],
  );
  const share = randomBytes(32).toString("base64url");
  await sql(
    "insert into share_links (parent_id, token_hash, expires_at) values ($1, $2, now() + interval '1 day')",
    [parent.id, createHash("sha256").update(`share:${share}`).digest("base64url")],
  );
  const senior = randomBytes(32).toString("base64url");
  await sql(
    "insert into memberships (circle_id, role, status, link_token_hash) values ($1, 'senior', 'active', $2)",
    [circle.id, createHash("sha256").update(`senior-link:${senior}`).digest("base64url")],
  );
  return { id: parent.id, share, senior };
}

test("a forced server error reaches Sentry with ids, and no personal or medical content", async ({
  page,
}) => {
  const userId = await signIn(page);
  const { id } = await family(userId);
  const response = await page.request.post(`/api/dev/parents/${id}/fail`, {
    data: {
      // Unique each time: Sentry drops an error identical to the one just before it.
      medication: `Warfarin 5 mg (${randomBytes(4).toString("hex")})`,
      email: "margaret.ellis@example.com",
      fullName: "Margaret Ellis",
      allergy: "Penicillin",
    },
  });
  expect(response.status()).toBe(500);
  expect(await response.json()).toEqual({ error: "server" });

  await expect
    .poll(() => sentryEvents().filter((e) => e.event.tags?.parentId === id))
    .toHaveLength(1);
  const [{ event, raw, from }] = sentryEvents().filter((e) => e.event.tags?.parentId === id);
  expect(from).toBe("server");
  expect(event.tags).toMatchObject({ route: "/api/dev/parents/[id]/fail", parentId: id });
  expect(event.user).toEqual({ id: userId });
  expect(event.exception!.values[0]).toMatchObject({
    type: "Error",
    value: 'Could not save "[redacted]" for [email]',
  });
  if (event.request) {
    expect(
      Object.keys(event.request).every((key) => ["method", "url", "headers"].includes(key)),
    ).toBe(true);
  }
  for (const secret of PRIVATE) expect(raw, secret).not.toContain(secret);
});

test("a browser error on a shared card (S05) reaches Sentry without the link's token or the card", async ({
  page,
}) => {
  const { id, share } = await family(await signIn(page));
  const stranger = await page.context().browser()!.newPage();
  await stranger.goto(`/share/${share}`);
  await expect(stranger.getByText("Penicillin")).toBeVisible();
  // Step 24: Sentry starts once the page has loaded (src/instrumentation-client.ts).
  await stranger.waitForFunction(() => "__SENTRY__" in window);
  // A short marker, kept by the scrubber, finds this test's error among the others.
  const marker = randomBytes(4).toString("hex");
  await stranger.evaluate((marker) => {
    setTimeout(() => {
      throw new Error(`Could not show "Penicillin" for margaret.ellis@example.com (${marker})`);
    });
  }, marker);
  const mine = () => sentryEvents().filter((e) => e.from === "browser" && e.raw.includes(marker));
  await expect.poll(mine).toHaveLength(1);
  const [{ event, raw }] = mine();
  expect(event.exception!.values[0].value).toBe(
    `Could not show "[redacted]" for [email] (${marker})`,
  );
  expect(event.request?.url).toBe(`http://localhost:${PORT}/share/[token]`);
  expect(event).not.toHaveProperty("user");
  for (const secret of [...PRIVATE, share, id]) expect(raw, secret).not.toContain(secret);
  await stranger.close();
});

test("Step 24: Sentry's code is fetched only after the card has loaded, never before", async ({
  page,
}) => {
  const { share } = await family(await signIn(page));
  const stranger = await page.context().browser()!.newPage();
  // Each script, read in full, with whether it arrived before or after the page's load event.
  const scripts: Promise<{ url: string; sentry: boolean; afterLoad: boolean }>[] = [];
  let loaded = false;
  stranger.on("load", () => (loaded = true));
  stranger.on("response", (response) => {
    if (!/\.js(\?|$)/.test(response.url())) return;
    const afterLoad = loaded;
    scripts.push(
      response
        .text()
        .catch(() => "")
        .then((body) => ({ url: response.url(), sentry: body.includes("__SENTRY__"), afterLoad })),
    );
  });
  await stranger.goto(`/share/${share}`, { waitUntil: "load" });
  await stranger.waitForFunction(() => "__SENTRY__" in window);
  const all = await Promise.all(scripts);
  expect(all.filter((s) => s.sentry && !s.afterLoad).map((s) => s.url)).toEqual([]);
  expect(all.some((s) => s.sentry && s.afterLoad)).toBe(true);
  await stranger.close();
});

/** A <script> tag for Umami: its address or its site id. */
const UMAMI_TAG = /<script[^>]*(umami|data-website-id)/i;

/**
 * The page as the server sent it (static HTML) and as the browser ended up: no Umami tag, and no
 * tracker running. (The root layout's own data names the script on every page, as text; only a
 * tag would load it.)
 */
async function expectNoUmami(page: Page, url: string) {
  const sent = await page.request.get(url);
  expect(await sent.text(), url).not.toMatch(UMAMI_TAG);
  await page.goto(url);
  expect(await page.content(), url).not.toMatch(UMAMI_TAG);
  expect(await page.locator("script[data-website-id], script[src*='umami']").count(), url).toBe(0);
  expect(await page.evaluate(() => "umami" in window), url).toBe(false);
}

test("Umami: family pages counted as patterns; never on S16/S17 or S05", async ({ page }) => {
  const userId = await signIn(page);
  const { id, share, senior } = await family(userId);
  const views = () =>
    umami().filter((r) => r.from === "browser" && !r.payload.name && r.raw.includes("/dashboard"));

  // The dashboard, then the card: sent as patterns, the tracker's own page tracking off.
  expect(await (await page.request.get("/dashboard")).text()).toMatch(UMAMI_TAG);
  await page.goto("/dashboard");
  await page.goto(`/dashboard/parents/${id}/card`);
  await expect
    .poll(() => views().map((v) => v.payload.url))
    .toEqual(expect.arrayContaining(["/dashboard", "/dashboard/parents/[id]/card"]));
  for (const view of views()) {
    expect(view.payload.title).toBe("NextOfKin");
    expect(view.attrs).toMatchObject({ autoTrack: "false", doNotTrack: "true" });
  }
  const sentSoFar = JSON.stringify(umami());
  for (const secret of [...PRIVATE, id, userId]) expect(sentSoFar, secret).not.toContain(secret);

  // A stranger with the shared card, and Margaret on her own pages: no tag, nothing sent.
  const stranger = await page.context().browser()!.newPage();
  await expectNoUmami(stranger, `/share/${share}`);
  await expectNoUmami(stranger, "/share-ended");
  await stranger.close();
  const margaret = await page.context().browser()!.newPage();
  await margaret.goto(`/senior/t/${senior}`);
  await expect(margaret).toHaveURL(/\/senior\/checkin$/);
  await expectNoUmami(margaret, "/senior/checkin");
  await expectNoUmami(margaret, "/senior/who-can-see");
  await expectNoUmami(margaret, "/senior/start");
  await margaret.close();
  await page.waitForTimeout(1_000);
  // Other tests run at the same time, so count nothing: no page view, from any test, ever names
  // a senior page or a shared card.
  const pages = umami()
    .filter((r) => r.from === "browser")
    .map((r) => [r.payload.url, r.payload.referrer].join(" "));
  expect(pages.filter((p) => /\/(senior|share)/.test(p))).toEqual([]);
});

test("events: a wizard step from the browser; a share link and an export from the server", async ({
  page,
}) => {
  const userId = await signIn(page);
  const named = (name: string) => umami().filter((r) => r.payload.name === name);
  const before = {
    shared: named("card_shared").length,
    exports: named("export_downloaded").length,
  };

  await page.goto("/dashboard/parents/new/1");
  await page.getByLabel("Full name").fill("Margaret Ellis");
  await page.getByLabel("Date of birth").fill("1948-03-04");
  await page.getByLabel("Primary language").fill("English");
  await page.getByRole("button", { name: "Save & continue" }).click();
  await expect(page).toHaveURL(/\/setup\/2$/);
  const step = () =>
    named("wizard_step_completed").filter((r) => r.payload.url === "/dashboard/parents/new/1");
  await expect.poll(step).not.toHaveLength(0);
  expect(step()[0]).toMatchObject({ from: "browser", payload: { data: { step: 1 } } });

  const { id } = await family(userId);
  expect(
    (await page.request.post(`/api/v1/parents/${id}/share-links`, { data: {} })).status(),
  ).toBe(201);
  expect((await page.request.get(`/api/v1/parents/${id}/export.pdf`)).status()).toBe(200);
  await expect.poll(() => named("card_shared").length).toBeGreaterThan(before.shared);
  await expect.poll(() => named("export_downloaded").length).toBeGreaterThan(before.exports);
  for (const event of [...named("card_shared"), ...named("export_downloaded")]) {
    expect(event.from).toBe("server");
    expect(event.userAgent).toMatch(/^Mozilla\/5\.0 .*NextOfKin/);
    expect(event.payload).not.toHaveProperty("data");
    expect(event.payload.url).toBe("/");
  }
  const all = JSON.stringify(umami());
  for (const secret of [...PRIVATE, id, userId]) expect(all, secret).not.toContain(secret);
});
