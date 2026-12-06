import { randomInt, randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { OUTBOX } from "./env";
import { sql } from "./family";

test.use({ viewport: { width: 390, height: 844 }, timezoneId: "America/Denver" });

// A 1×1 PNG, so the photo upload really runs.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

const randomAddress = () => `10.${randomInt(256)}.${randomInt(256)}.${randomInt(1, 255)}`;

async function signIn(page: Page) {
  const email = `${randomUUID()}@example.com`;
  // Each person signs in from their own address, as families do: the per-address limit (20 an
  // hour) is for one home or hospital, not for a whole test run from one computer.
  await page.context().setExtraHTTPHeaders({ "X-Forwarded-For": randomAddress() });
  await page.goto("/login");
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("button", { name: "Email me a sign-in link" }).click();
  await expect(page.getByText("Check your inbox")).toBeVisible();
  const mail = readdirSync(OUTBOX)
    .map(
      (file) =>
        JSON.parse(readFileSync(path.join(OUTBOX, file), "utf8")) as { to: string; text: string },
    )
    .find((m) => m.to === email)!;
  await page.goto(/http\S+/.exec(mail.text)![0]);
  await expect(page).toHaveURL("/dashboard");
}

const save = (page: Page) => page.getByRole("button", { name: "Save & continue" }).click();

async function profile(page: Page) {
  await page.getByLabel("Full name").fill("Margaret Ellis");
  await page.getByLabel("Date of birth").fill("1948-03-04");
  await page.getByLabel("Primary language").fill("English");
}

test("a new account sees only “Add your parent”", async ({ page }) => {
  await signIn(page);
  await expect(page.locator("main").getByRole("link")).toHaveText(["Add your parent"]);
  await expect(page.locator("main").getByRole("button")).toHaveCount(0);
});

test("set up with skips, land on the dashboard, and the link opens the senior’s page", async ({
  page,
  browser,
}) => {
  await signIn(page);
  await page.getByRole("link", { name: "Add your parent" }).click();
  await expect(page).toHaveURL("/dashboard/parents/new/1");
  await expect(page.getByText("Step 1 of 5 — Profile")).toBeVisible();

  await page.getByLabel("Date of birth").fill("2000-01-01");
  await expect(page.getByText(/That makes them \d+\. Is the year right\?/)).toBeVisible();
  await save(page);
  await expect(page.getByText("Please add your parent’s full name.")).toBeVisible();
  await expect(page).toHaveURL("/dashboard/parents/new/1");

  await profile(page);
  await expect(page.getByText(/Is the year right/)).toHaveCount(0);
  await page
    .locator("input[type=file]")
    .setInputFiles({ name: "margaret.png", mimeType: "image/png", buffer: PNG });
  await save(page);
  await expect(page).toHaveURL(/\/dashboard\/parents\/[0-9a-f-]{36}\/setup\/2$/);
  const parentId = page.url().split("/").at(-3)!;

  await expect(page.getByText("Step 2 of 5 — Medical")).toBeVisible();
  await page.getByRole("link", { name: "Do later" }).click();

  await expect(page.getByText("Step 3 of 5 — Medications")).toBeVisible();
  await page.getByLabel("No regular medications").check();
  await expect(
    page.getByText("The emergency card will say “No regular medications”."),
  ).toBeVisible();
  await save(page);

  await expect(page.getByText("Step 4 of 5 — Contacts")).toBeVisible();
  await page.getByRole("link", { name: "Do later" }).click();

  await expect(page.getByText("Step 5 of 5 — Family")).toBeVisible();
  const link = (await page.getByText(/\/senior\/t\//).innerText()).trim();
  expect(link).toMatch(/^http:\/\/localhost:3100\/senior\/t\/[\w-]{43}$/);
  await expect(
    page.getByRole("img", { name: "QR code for Margaret’s personal link" }).locator("svg"),
  ).toBeVisible();
  await page.getByLabel("Check-in time").fill("09:00");
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page).toHaveURL("/dashboard");

  await expect(page.getByRole("heading", { name: "Margaret Ellis" })).toBeVisible();
  await expect(page.locator("main img")).toHaveCount(1);
  // Step 11: until Margaret's phone reports a zone, the check-in runs in the zone it was set up in.
  await expect(page.getByText("Not yet · due 9:00 AM")).toBeVisible();
  const [zones] = await sql("select setup_timezone, senior_timezone from parents where id = $1", [
    parentId,
  ]);
  expect(zones).toEqual({ setup_timezone: "America/Denver", senior_timezone: null });
  // The new account has no name yet, but still counts.
  await expect(page.getByText("2 people · Margaret")).toBeVisible();
  await expect(page.getByRole("link", { name: "View Emergency Card" })).toBeVisible();
  const checklist = page.locator("li");
  await expect(checklist).toHaveText([
    /Emergency card\s*To do/,
    /Medications\s*Done/,
    /Emergency contacts\s*To do/,
    /Family invited\s*To do/,
    /Daily check-in\s*Done/,
  ]);
  await expect(checklist.getByRole("link")).toHaveCount(3);
  await expect(page.getByRole("link", { name: /Emergency card/ })).toHaveAttribute(
    "href",
    `/dashboard/parents/${parentId}/setup/2`,
  );
  await expect(page.getByRole("link", { name: /Emergency contacts/ })).toHaveAttribute(
    "href",
    `/dashboard/parents/${parentId}/setup/4`,
  );

  // The link was shown once. Going back to step 5 offers a new one instead.
  await page.goto(`/dashboard/parents/${parentId}/setup/5`);
  await expect(page.getByRole("button", { name: "Make Margaret’s link" })).toBeVisible();
  await expect(page.getByText(/\/senior\/t\//)).toHaveCount(0);

  const senior = await browser.newContext({ timezoneId: "America/Los_Angeles" });
  const phone = await senior.newPage();
  await phone.goto(link);
  await expect(phone).toHaveURL("/senior/checkin");
  await expect(
    phone.getByRole("heading", { name: /^(Hello|Good (morning|afternoon|evening)), Margaret$/ }),
  ).toBeVisible();
  await phone.waitForResponse((r) => r.url().endsWith("/api/v1/senior/timezone"));
  await senior.close();

  await page.goto("/dashboard");
  await expect(page.getByText("Not yet · due 9:00 AM")).toBeVisible();
});

test("a failed save keeps everything typed and says so; offline saves nothing", async ({
  page,
  context,
}) => {
  await signIn(page);
  await page.goto("/dashboard/parents/new/1");
  await profile(page);
  await page.route("**/api/v1/parents", (route) => route.fulfill({ status: 500 }));
  await save(page);
  await expect(
    page.getByText(
      "We couldn’t save this just now. Everything you typed is still here — please try again.",
    ),
  ).toBeVisible();
  await expect(page.getByLabel("Full name")).toHaveValue("Margaret Ellis");
  await expect(page).toHaveURL("/dashboard/parents/new/1");

  await page.unroute("**/api/v1/parents");
  await context.setOffline(true);
  await save(page);
  await expect(page.getByText(/You’re offline, so nothing was saved/)).toBeVisible();
  await expect(page.getByLabel("Primary language")).toHaveValue("English");
  await context.setOffline(false);
  await page.waitForTimeout(1000);
  await expect(page).toHaveURL("/dashboard/parents/new/1");
  await save(page);
  await expect(page).toHaveURL(/\/setup\/2$/);
});

test("medication typed but not added is not lost silently", async ({ page }) => {
  await signIn(page);
  await page.goto("/dashboard/parents/new/1");
  await profile(page);
  await save(page);
  await expect(page).toHaveURL(/\/setup\/2$/);
  await page.goto(page.url().replace(/2$/, "3"));
  await page.getByLabel("Medicine").fill("Lisinopril");
  await save(page);
  await expect(page.getByText("This medication isn’t added yet.")).toBeVisible();
  await page.getByLabel("Dose").fill("10 mg");
  await page.getByLabel("When it’s taken").fill("Morning");
  await page.getByRole("button", { name: "Add medication" }).click();
  await expect(page.getByText("Lisinopril — 10 mg")).toBeVisible();
  await save(page);
  await expect(page).toHaveURL(/\/setup\/4$/);
});

test("step 2: a DNR without a proxy is a gentle prompt, never a block", async ({ page }) => {
  await signIn(page);
  await page.goto("/dashboard/parents/new/1");
  await profile(page);
  await save(page);
  await expect(page).toHaveURL(/\/setup\/2$/);
  await page.getByRole("button", { name: "Add an allergy" }).click();
  await page.getByLabel("Allergy 1").fill("Penicillin");
  await page.getByText("Severe", { exact: true }).click();
  await page.getByText("Yes", { exact: true }).click();
  await expect(page.getByText("Hospitals often ask who can speak for Margaret.")).toBeVisible();
  await save(page);
  await expect(page).toHaveURL(/\/setup\/3$/);
});

test("the dashboard keeps the last status when it can’t update", async ({ page }) => {
  await signIn(page);
  await page.goto("/dashboard/parents/new/1");
  await profile(page);
  await save(page);
  await expect(page).toHaveURL(/\/setup\/2$/);
  await page.goto("/dashboard");
  await page.route(/\/api\/v1\/parents\/[0-9a-f-]{36}$/, (route) => route.abort());
  // Keep nudging until the page is ready to listen: a fresh dev server can still be loading it.
  await expect(async () => {
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(
      page.getByText(/Couldn’t update — showing \d{1,2}:\d{2}\s?[AP]M status/),
    ).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 20_000 });
  await expect(page.getByRole("heading", { name: "Margaret Ellis" })).toBeVisible();
});

test("typing before the page has loaded is never lost", async ({ page }) => {
  await signIn(page);
  // A slow phone: the page is drawn, but its code arrives 3 seconds later. On the context, so the
  // service worker's fetches are slowed too (Step 19).
  await page.context().route("**/_next/static/chunks/**", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 3000));
    await route.continue();
  });
  await page.goto("/dashboard/parents/new/1", { waitUntil: "commit" });
  await page.getByLabel("Full name").fill("Margaret Ellis");
  await page.getByLabel("Date of birth").fill("2000-01-01");
  await expect(page.getByText(/That makes them \d+\. Is the year right\?/)).toBeVisible();
  await page.getByLabel("Date of birth").fill("1948-03-04");
  await page.getByLabel("Primary language").fill("English");
  await save(page);
  await expect(page).toHaveURL(/\/setup\/2$/);
});
