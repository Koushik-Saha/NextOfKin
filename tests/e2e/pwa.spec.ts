import { createHash, randomBytes } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { signIn, sql } from "./family";

// Step 19: the installable app. The service worker is real here: these tests run it.

test.use({ viewport: { width: 390, height: 844 } });

/** Margaret, with an allergy on her card, and the signed-in person as her Admin. */
async function family(page: Page, { setUp = true } = {}) {
  const adminId = await signIn(page);
  const [parent] = await sql(
    `insert into parents (full_name, date_of_birth, primary_language, checklist_dismissed_at)
     values ('Margaret Ellis', '1948-03-04', 'English', $1) returning id`,
    [setUp ? new Date() : null],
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
  return { id: parent.id as string, circleId: circle.id as string };
}

/**
 * Waits until the service worker runs this page, as it does from the second visit on. A page
 * loaded once the worker is active is always its own; taking over an open page can lag.
 */
async function controlled(page: Page) {
  await page.evaluate(() => navigator.serviceWorker.ready);
  if (!(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))))
    await page.reload();
  await expect
    .poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)), {
      timeout: 20_000,
    })
    .toBe(true);
}

const savedPages = (page: Page) =>
  page.evaluate(async () => {
    const cache = await caches.open("nok-pages-v1");
    return (await cache.keys()).map((request) => new URL(request.url).pathname);
  });

const manifestHref = (page: Page) =>
  page
    .locator('link[rel="manifest"]')
    .evaluateAll((links) => links.map((link) => link.getAttribute("href")));

test("family pages start the service worker and link the app manifest", async ({ page }) => {
  await family(page);
  await page.goto("/dashboard");
  const registration = await page.evaluate(async () => {
    const ready = await navigator.serviceWorker.ready;
    return { scope: ready.scope, script: ready.active?.scriptURL };
  });
  expect(new URL(registration.scope).pathname).toBe("/");
  expect(new URL(registration.script!).pathname).toBe("/sw.js");
  expect(await manifestHref(page)).toEqual(["/manifest.webmanifest"]);
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute(
    "href",
    "/icons/apple-touch-icon.png",
  );
  // The manifest and its icons are served.
  for (const url of ["/manifest.webmanifest", "/icons/icon-192.png", "/icons/maskable-512.png"])
    expect((await page.request.get(url)).status(), url).toBe(200);

  // Chrome's own verdict: installable, with no errors in the manifest.
  const cdp = await page.context().newCDPSession(page);
  const manifest = (await cdp.send("Page.getAppManifest")) as {
    url: string;
    errors: unknown[];
  };
  expect(new URL(manifest.url).pathname).toBe("/manifest.webmanifest");
  expect(manifest.errors).toEqual([]);
  const { installabilityErrors } = (await cdp.send("Page.getInstallabilityErrors")) as {
    installabilityErrors: { errorId: string }[];
  };
  // Test browsers run like private windows, which never install; nothing else may be wrong.
  expect(installabilityErrors.map((e) => e.errorId).filter((id) => id !== "in-incognito")).toEqual(
    [],
  );
});

test("public pages and S05 never start the service worker, and have no manifest", async ({
  browser,
}) => {
  const token = randomBytes(32).toString("base64url");
  const [parent] = await sql(
    `insert into parents (full_name, date_of_birth, primary_language)
     values ('Margaret Ellis', '1948-03-04', 'English') returning id`,
  );
  await sql("insert into circles (parent_id) values ($1)", [parent.id]);
  await sql("insert into share_links (parent_id, token_hash) values ($1, $2)", [
    parent.id,
    createHash("sha256").update(`share:${token}`).digest("base64url"),
  ]);
  const context = await browser.newContext();
  const page = await context.newPage();
  for (const url of ["/", "/privacy", "/login", `/share/${token}`]) {
    await page.goto(url);
    await page.waitForLoadState("load");
    expect(await manifestHref(page), url).toEqual([]);
    // Long enough for a registration to have started, had there been one.
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => navigator.serviceWorker.getRegistrations()), url).toEqual([]);
  }
  await expect(page.getByText("Margaret Ellis")).toBeVisible();
  await context.close();
});

test("the card, once loaded, opens in airplane mode: Last synced, and Share/Print off", async ({
  page,
  context,
}) => {
  const f = await family(page);
  const card = `/dashboard/parents/${f.id}/card`;
  await page.goto(card);
  await controlled(page);
  // The first visit came before the worker; this one is saved.
  await page.reload();
  await expect.poll(() => savedPages(page)).toContain(card);
  // Saved three hours ago, as far as the copy says: the strip must show that time, not now.
  const stamp = new Date(Date.now() - 3 * 3_600_000).toISOString();
  await page.evaluate(
    async ({ url, stamp }) => {
      const cache = await caches.open("nok-pages-v1");
      const saved = (await cache.match(url))!;
      const headers = new Headers(saved.headers);
      headers.set("x-nok-synced-at", stamp);
      await cache.put(url, new Response(await saved.text(), { headers }));
    },
    { url: card, stamp },
  );

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByText("Margaret Ellis")).toBeVisible();
  await expect(page.getByText("Penicillin — severe")).toBeVisible();
  // The time on the strip is the saved copy's fetch time.
  const time = await page.evaluate(
    (iso) =>
      new Date(iso).toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      }),
    stamp,
  );
  await expect(page.getByRole("status")).toHaveText(`You’re offline. Last synced ${time}.`);
  const bar = page.getByRole("navigation", { name: "Card actions" });
  await expect(bar.getByRole("button", { name: "Share" })).toBeDisabled();
  await expect(bar.getByRole("link", { name: "Print" })).toHaveAttribute("aria-disabled", "true");
  await expect(bar.getByRole("link", { name: "Print" })).not.toHaveAttribute("href");
  await expect(bar.getByRole("link", { name: "Edit" })).toHaveAttribute("aria-disabled", "true");

  // Back online, everything works again.
  await context.setOffline(false);
  await page.reload();
  await expect(page.getByRole("status")).toHaveCount(0);
  await expect(bar.getByRole("button", { name: "Share" })).toBeEnabled();
  await expect(bar.getByRole("link", { name: "Print" })).toHaveAttribute(
    "href",
    `/api/v1/parents/${f.id}/export.pdf`,
  );
});

test("the dashboard saves each card, so a card never opened here still opens offline", async ({
  page,
  context,
}) => {
  const f = await family(page);
  await page.goto("/dashboard");
  await controlled(page);
  await page.reload();
  const card = `/dashboard/parents/${f.id}/card`;
  await expect
    .poll(() => savedPages(page), { timeout: 45_000 })
    .toEqual(expect.arrayContaining(["/dashboard", card]));

  await context.setOffline(true);
  await page.reload();
  // S06 offline: the saved status, said to be saved.
  await expect(page.getByRole("heading", { name: "Margaret Ellis" })).toBeVisible();
  await expect(
    page.getByText(/Couldn’t update — showing \d{1,2}:\d{2}\s?[AP]M status/),
  ).toBeVisible();
  await page.getByRole("link", { name: "View Emergency Card" }).click();
  await expect(page).toHaveURL(card);
  await expect(page.getByText("Penicillin — severe")).toBeVisible();
  await expect(page.getByText(/^You’re offline\. Last synced /)).toBeVisible();
  // Pages that were never saved are not faked.
  expect(await savedPages(page)).not.toContain(`/dashboard/parents/${f.id}/medications`);
});

test("logging out removes every saved page from the phone", async ({ page }) => {
  const f = await family(page);
  await page.goto(`/dashboard/parents/${f.id}/card`);
  await controlled(page);
  await page.reload();
  await expect.poll(() => savedPages(page)).not.toEqual([]);
  await page.goto("/dashboard/settings");
  await page.getByRole("button", { name: /Log out/ }).click();
  await expect(page).toHaveURL("/login");
  expect(await savedPages(page)).toEqual([]);
});

/** What Chrome sends when the app can be installed. */
const offerInstall = (page: Page) =>
  page.evaluate(() => {
    const event = new Event("beforeinstallprompt", { cancelable: true }) as Event & {
      prompt: () => Promise<void>;
      userChoice: Promise<{ outcome: string }>;
    };
    event.prompt = async () => {
      (window as unknown as { prompted: number }).prompted =
        ((window as unknown as { prompted?: number }).prompted ?? 0) + 1;
    };
    event.userChoice = Promise.resolve({ outcome: "accepted" });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });

test("the install banner: after setup, never on load, once only", async ({ page }) => {
  await family(page);
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { name: "Margaret Ellis" })).toBeVisible();
  const banner = page.getByText("Put Margaret’s card on your home screen");
  // Nothing until Chrome offers to install, and Chrome's own bar is held back.
  await expect(banner).toHaveCount(0);
  expect(await offerInstall(page)).toBe(true);
  await expect(banner).toBeVisible();
  await page.getByRole("button", { name: "Add to home screen" }).click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { prompted?: number }).prompted))
    .toBe(1);
  await expect(banner).toHaveCount(0);

  // Once only: offered again later, it stays away.
  await page.reload();
  await expect(page.getByRole("heading", { name: "Margaret Ellis" })).toBeVisible();
  await offerInstall(page);
  await page.waitForTimeout(300);
  await expect(banner).toHaveCount(0);
});

test("the install banner can be dismissed for good, and waits for setup", async ({ page }) => {
  const f = await family(page, { setUp: false });
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { name: "Margaret Ellis" })).toBeVisible();
  await offerInstall(page);
  await page.waitForTimeout(300);
  // Setup isn't done (the checklist is still showing).
  await expect(page.getByText("Put Margaret’s card on your home screen")).toHaveCount(0);

  await sql("update parents set checklist_dismissed_at = now() where id = $1", [f.id]);
  await page.reload();
  await offerInstall(page);
  const banner = page.getByText("Put Margaret’s card on your home screen");
  await expect(banner).toBeVisible();
  await page.getByRole("button", { name: "Dismiss" }).click();
  await expect(banner).toHaveCount(0);
  await page.reload();
  await offerInstall(page);
  await page.waitForTimeout(300);
  await expect(banner).toHaveCount(0);
});

test("iPhone: the banner says how to add it from Safari's Share menu", async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    userAgent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1",
  });
  const page = await context.newPage();
  await family(page);
  await page.goto("/dashboard");
  await expect(page.getByText("Put Margaret’s card on your home screen")).toBeVisible();
  await expect(
    page.getByText(/In Safari, tap Share, then “Add to Home Screen”\. It opens in one tap/),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Add to home screen" })).toHaveCount(0);
  await context.close();
});

test("the senior's page installs as its own icon, opening S16, with no install offer", async ({
  page,
}) => {
  const token = randomBytes(32).toString("base64url");
  const [parent] = await sql(
    `insert into parents (full_name, date_of_birth, primary_language)
     values ('Margaret Ellis', '1948-03-04', 'English') returning id`,
  );
  const [circle] = await sql("insert into circles (parent_id) values ($1) returning id", [
    parent.id,
  ]);
  await sql(
    "insert into memberships (circle_id, role, status, link_token_hash) values ($1, 'senior', 'active', $2)",
    [circle.id, createHash("sha256").update(`senior-link:${token}`).digest("base64url")],
  );
  await page.goto(`/senior/t/${token}`);
  await expect(page).toHaveURL("/senior/checkin");
  expect(await manifestHref(page)).toEqual(["/senior.webmanifest"]);
  const manifest = (await (await page.request.get("/senior.webmanifest")).json()) as {
    start_url: string;
    scope: string;
  };
  expect(manifest).toMatchObject({ start_url: "/senior/checkin", scope: "/senior/" });

  const cdp = await page.context().newCDPSession(page);
  const { installabilityErrors } = (await cdp.send("Page.getInstallabilityErrors")) as {
    installabilityErrors: { errorId: string }[];
  };
  expect(installabilityErrors.map((e) => e.errorId).filter((id) => id !== "in-incognito")).toEqual(
    [],
  );
  // Chrome's install bar is held back, and nothing of ours offers to install.
  expect(await offerInstall(page)).toBe(true);
  await page.waitForTimeout(300);
  await expect(page.getByText(/home screen/i)).toHaveCount(0);
  // The senior's page is never saved for offline (it changes with the time of day).
  await page.evaluate(() => navigator.serviceWorker.ready);
  expect(await savedPages(page)).toEqual([]);
});
