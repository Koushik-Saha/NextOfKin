import { randomBytes, createHash } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { signIn, sql } from "./family";

test.use({ viewport: { width: 390, height: 844 }, timezoneId: "America/Denver" });

/** Margaret's card with an allergy and a contact, Sarah as Admin. */
async function family(page: Page) {
  const adminId = await signIn(page);
  const [parent] = await sql(
    `insert into parents (full_name, date_of_birth, primary_language, senior_timezone, card_updated_at, dnr_status)
     values ('Margaret Ellis', '1948-03-04', 'English', 'America/Denver', now(), 'yes') returning id`,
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
  return { id: parent.id as string, circleId: circle.id as string };
}

const EXPIRY = /^Link expires [A-Z][a-z]{2} \d{1,2}, \d{4}$/;
const views = async (parentId: string) =>
  (
    await sql<{ n: number }>(
      "select count(*)::int as n from audit_log where parent_id = $1 and action = 'share_view'",
      [parentId],
    )
  )[0].n;

test("share the card: the link opens S05 with its expiry, is logged, and revoking kills it", async ({
  page,
  browser,
}) => {
  const f = await family(page);
  await page.goto(`/dashboard/parents/${f.id}/card`);
  await page.getByRole("button", { name: "Share" }).click();
  const sheet = page.getByRole("dialog", { name: "Share Margaret’s card" });
  await sheet.getByRole("button", { name: "Create a share link" }).click();
  await expect(sheet.getByText(EXPIRY)).toBeVisible();
  const url = (await sheet.getByText(/\/share\//).textContent())!.trim();
  await sheet.getByRole("button", { name: "Show QR" }).click();
  await expect(
    sheet.getByRole("img", { name: "QR code for Margaret’s card" }).locator("svg"),
  ).toBeVisible();

  // A hospital phone: no account, and no JavaScript needed to read the card.
  const hospital = await browser.newContext({
    viewport: { width: 390, height: 844 },
    javaScriptEnabled: false,
  });
  const reader = await hospital.newPage();
  const response = await reader.goto(new URL(url).pathname);
  expect(response!.status()).toBe(200);
  await expect(reader.getByRole("heading", { name: "Emergency card" })).toBeVisible();
  await expect(reader.getByText(EXPIRY)).toBeVisible();
  // "Last updated" at the top, in the card's identity block.
  await expect(
    reader
      .getByRole("main")
      .getByText(/^Last updated /)
      .first(),
  ).toBeVisible();
  await expect(reader.getByText("Margaret Ellis")).toBeVisible();
  await expect(reader.getByText("Penicillin")).toBeVisible();
  // Allergies come straight after identity.
  const labels = await reader.locator("main h2").allTextContents();
  expect(labels.slice(0, 2)).toEqual(["Identity", "Allergies"]);
  // Nothing to navigate to: every link is a phone number.
  const hrefs = await reader
    .locator("a")
    .evaluateAll((all) => all.map((a) => a.getAttribute("href")));
  expect(hrefs.length).toBeGreaterThan(0);
  expect(hrefs.every((href) => href?.startsWith("tel:"))).toBe(true);
  expect(await reader.context().cookies()).toEqual([]);
  // Body text is at least 17px.
  const body = await reader
    .getByText("Not a medical device. In an emergency call 911.")
    .evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
  expect(body).toBeGreaterThanOrEqual(17);
  expect(await views(f.id)).toBe(1);

  // Revoked from the sheet, the same address is the dead-link page.
  await sheet.getByRole("button", { name: "Revoke link" }).first().click();
  await page
    .getByRole("dialog")
    .filter({ hasText: "Revoke this link" })
    .getByRole("button", { name: "Revoke link" })
    .click();
  await expect(
    sheet.getByText("That link was revoked. It no longer opens the card."),
  ).toBeVisible();
  const dead = await reader.goto(new URL(url).pathname);
  expect(dead!.status()).toBe(404);
  await expect(
    reader.getByRole("heading", {
      name: "This link is no longer active — ask the family for a new one.",
    }),
  ).toBeVisible();
  await expect(reader.getByText("Margaret Ellis")).toHaveCount(0);
  expect(await views(f.id)).toBe(1);
  await hospital.close();
});

test("an expired link shows the same dead page as a revoked or made-up one", async ({ page }) => {
  const f = await family(page);
  const token = randomBytes(32).toString("base64url");
  await sql(
    "insert into share_links (parent_id, token_hash, expires_at) values ($1, $2, now() - interval '1 minute')",
    [f.id, createHash("sha256").update(`share:${token}`).digest("base64url")],
  );
  const pages = [];
  for (const t of [token, randomBytes(32).toString("base64url")]) {
    const response = await page.goto(`/share/${t}`);
    expect(response!.status()).toBe(404);
    pages.push(await page.locator("main").innerText());
  }
  expect(pages[0]).toBe(pages[1]);
  expect(pages[0]).toContain("This link is no longer active — ask the family for a new one.");
  expect(await views(f.id)).toBe(0);
});

test("a Viewer sees the card without Share", async ({ page, browser }) => {
  const f = await family(page);
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const viewer = await context.newPage();
  const viewerId = await signIn(viewer);
  await sql(
    "insert into memberships (circle_id, user_id, role, status) values ($1, $2, 'viewer', 'active')",
    [f.circleId, viewerId],
  );
  await viewer.goto(`/dashboard/parents/${f.id}/card`);
  await expect(viewer.getByText("Margaret Ellis")).toBeVisible();
  await expect(viewer.getByRole("button", { name: "Share" })).toHaveCount(0);
  await context.close();
});
