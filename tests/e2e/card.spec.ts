import { expect, test, type Browser, type Page } from "@playwright/test";
import { signIn, sql } from "./family";

test.use({ viewport: { width: 390, height: 844 }, timezoneId: "America/Denver" });

/** Margaret's whole card, as an Admin has filled it in. */
async function sampleFamily(adminId: string, { full = true } = {}) {
  const [parent] = await sql(
    `insert into parents (full_name, date_of_birth, primary_language, home_address, blood_type,
       dnr_status, proxy_name, proxy_phone, pharmacy_name, pharmacy_phone, preferred_hospital,
       card_updated_at)
     values ('Margaret Ellis', '1948-03-04', 'English', $1, $2, $3, $4, $5, $6, $7, $8, now())
     returning id`,
    full
      ? [
          "12 Elm St, Springfield",
          "O+",
          "yes",
          "Sarah Ellis",
          "+12135550101",
          "Main St Pharmacy",
          "+12135550102",
          "St. Mary’s Hospital",
        ]
      : [null, null, "unknown", null, null, null, null, null],
  );
  const id = parent.id;
  const [circle] = await sql("insert into circles (parent_id) values ($1) returning id", [id]);
  await sql(
    "insert into memberships (circle_id, user_id, role, status) values ($1, $2, 'admin', 'active')",
    [circle.id, adminId],
  );
  if (full) {
    await sql(
      "insert into allergies (parent_id, allergen, severity, reaction) values ($1, 'Penicillin', 'severe', 'Hives')",
      [id],
    );
    await sql("insert into conditions (parent_id, name) values ($1, 'Type 2 diabetes')", [id]);
    await sql(
      `insert into medications (parent_id, name, dose, schedule, purpose, active, stopped_at)
       values ($1, 'Metformin', '500 mg', 'Morning and night', 'diabetes', true, null),
              ($1, 'Old pill', '1 mg', 'Morning', null, false, now())`,
      [id],
    );
    await sql(
      `insert into doctors (parent_id, name, office_phone, after_hours_phone, specialty, created_at)
       values ($1, 'Patel', '+12135550103', '+12135550104', 'Family medicine', now() - interval '1 minute'),
              ($1, 'Dr. Lee', '+12135550105', null, null, now())`,
      [id],
    );
    await sql(
      "insert into insurance (parent_id, kind, plan_name, member_id, group_number) values ($1, 'medicare', 'Medicare', '1EG4-TE5', 'G-77')",
      [id],
    );
    await sql(
      `insert into emergency_contacts (parent_id, name, relationship, phone, call_order)
       values ($1, 'Sarah', 'daughter', '+12135550106', 1), ($1, 'Tom', 'neighbor', '+12135550107', 2)`,
      [id],
    );
  }
  return { id, circleId: circle.id as string };
}

async function addViewer(browser: Browser, circleId: string) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  const viewerId = await signIn(page);
  await sql(
    "insert into memberships (circle_id, user_id, role, status) values ($1, $2, 'viewer', 'active')",
    [circleId, viewerId],
  );
  return { page, context };
}

const cardUrl = (id: string) => `/dashboard/parents/${id}/card`;
/**
 * Waits until the page is really drawn. Before that, a browser shows nothing at all, so "there is
 * no Edit button" would be true for the wrong reason.
 */
const drawn = (page: Page) => expect(page.getByRole("link", { name: "‹ Dashboard" })).toBeVisible();
const sectionLabels = (page: Page) => page.locator("main h2");
const NINE = [
  "Identity",
  "Allergies",
  "Directives",
  "Medications (1)",
  "Conditions",
  "Doctors",
  "Insurance",
  "Pharmacy & Hospital",
  "Emergency contacts — call in order",
];

test("the card shows all nine sections, in order, with the sample data", async ({ page }) => {
  const adminId = await signIn(page);
  const { id } = await sampleFamily(adminId);
  await page.goto(cardUrl(id));
  await drawn(page);

  await expect(sectionLabels(page)).toHaveText(NINE);
  const main = page.locator("main");
  await expect(main.getByText("Margaret Ellis")).toBeVisible();
  await expect(main.getByText(/Born March 4, 1948 · Age \d+/)).toBeVisible();
  await expect(main.getByText("12 Elm St, Springfield")).toBeVisible();
  await expect(main.getByText(/^Last updated /)).toBeVisible();
  await expect(main.getByText("TELL STAFF FIRST")).toBeVisible();
  await expect(main.getByText("Penicillin — severe")).toBeVisible();
  await expect(main.getByText("Reaction: Hives")).toBeVisible();
  await expect(main.getByText("DNR on file: YES")).toBeVisible();
  await expect(main.getByText("Metformin")).toBeVisible();
  // Only active medications are on the card.
  await expect(main.getByText("Old pill")).toHaveCount(0);
  await expect(main.getByText("Type 2 diabetes")).toBeVisible();
  await expect(main.getByText("1EG4-TE5")).toBeVisible();
  await expect(main.getByText("St. Mary’s Hospital")).toBeVisible();
  await expect(main.getByText("Not a medical device. In an emergency call 911.")).toBeVisible();

  // Every number is a full-width tap-to-call row with a Call verb.
  const calls = main.locator('a[href^="tel:"]');
  await expect(calls).toHaveText([
    /Call Sarah Ellis/,
    /Call Dr\. Patel — office/,
    /Call Dr\. Patel — after hours/,
    /Call Dr\. Lee — office/,
    /Call Main St Pharmacy/,
    /1\. Call Sarah \(daughter\)\s*\(213\) 555-0106/,
    /2\. Call Tom \(neighbor\)/,
  ]);
  await expect(calls.nth(1)).toHaveAttribute("href", "tel:+12135550103");
  for (const call of await calls.all()) {
    const box = (await call.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(56);
    expect(box.width).toBeGreaterThanOrEqual(300);
  }
  await expect(main.getByText("Primary doctor", { exact: false }).first()).toBeVisible();

  await expect(page.getByRole("link", { name: "Edit" })).toBeVisible();
  // Share (Step 15) and Print (Step 16) are on the bar too.
  await expect(page.getByRole("button", { name: "Share" })).toHaveCount(1);
  await expect(page.getByRole("link", { name: "Print" })).toHaveAttribute(
    "href",
    `/api/v1/parents/${id}/export.pdf`,
  );
  await expect(page.getByText(/Last updated \d+ days ago/)).toHaveCount(0);
});

test("a 31-day-old medication list shows the stale banner; 29 days does not", async ({ page }) => {
  const adminId = await signIn(page);
  const { id } = await sampleFamily(adminId);
  await sql("update medications set updated_at = now() - interval '31 days' where parent_id = $1", [
    id,
  ]);
  await page.goto(cardUrl(id));
  const banner = page.getByText(
    "Last updated 31 days ago. Please check the medications and conditions are still right.",
  );
  await expect(banner).toBeVisible();
  // Right under the identity banner.
  const identity = (await page.locator("main h2").first().locator("..").boundingBox())!;
  const stale = (await banner.boundingBox())!;
  expect(stale.y).toBeGreaterThan(identity.y);
  expect(stale.y).toBeLessThan(
    (await page.locator("main h2", { hasText: "Allergies" }).boundingBox())!.y,
  );
  await expect(page.getByRole("link", { name: "Review the card" })).toHaveAttribute(
    "href",
    `${cardUrl(id)}/edit`,
  );

  await page.goto("/dashboard");
  await expect(
    page.getByText("Emergency card last updated 31 days ago — tap to review."),
  ).toBeVisible();

  await sql("update medications set updated_at = now() - interval '29 days' where parent_id = $1", [
    id,
  ]);
  await page.goto(cardUrl(id));
  await expect(sectionLabels(page)).toHaveText(NINE);
  await expect(page.getByText(/days ago/)).toHaveCount(0);
});

test("a Viewer sees the identical card, with no Edit button and no way to edit", async ({
  page,
  browser,
}) => {
  const adminId = await signIn(page);
  const { id, circleId } = await sampleFamily(adminId);
  await sql("update medications set updated_at = now() - interval '40 days' where parent_id = $1", [
    id,
  ]);
  await page.goto(cardUrl(id));
  await expect(sectionLabels(page)).toHaveText(NINE);
  // The words themselves, whatever the styles have or have not finished doing to them.
  const adminCard = await page.locator("main").textContent();

  const viewer = await addViewer(browser, circleId);
  await viewer.page.goto(cardUrl(id));
  await expect(sectionLabels(viewer.page)).toHaveText(NINE);
  await drawn(viewer.page);
  await expect(viewer.page.getByRole("link", { name: /Call Dr\. Patel — office/ })).toBeVisible();
  // The stale warning tells a Viewer too, without the Admin's review link.
  const words = (text: string) => text.replace(/\s+/g, "");
  expect(words((await viewer.page.locator("main").textContent())!)).toBe(
    words(adminCard!.replace("Review the card", "")),
  );
  await expect(viewer.page.getByRole("link", { name: "Edit" })).toHaveCount(0);
  await expect(viewer.page.getByRole("link", { name: "Review the card" })).toHaveCount(0);
  // Printing is reading: a Viewer may print the card.
  await expect(viewer.page.getByRole("link", { name: "Print" })).toBeVisible();
  await viewer.page.goto(`${cardUrl(id)}/edit`);
  await expect(viewer.page.getByText(/could not be found|404/i).first()).toBeVisible();
  await expect(viewer.page.locator("form")).toHaveCount(0);
  await viewer.context.close();
});

test("empty sections fold to one line; DNR and insurance say Not recorded", async ({
  page,
  browser,
}) => {
  const adminId = await signIn(page);
  const { id, circleId } = await sampleFamily(adminId, { full: false });
  await page.goto(cardUrl(id));
  const main = page.locator("main");
  await expect(main.getByText("No allergies recorded — tap Edit to add")).toBeVisible();
  await expect(main.getByText("DNR on file: Not recorded — ask the family")).toBeVisible();
  await expect(main.getByText("Health care proxy: Not recorded")).toBeVisible();
  await expect(main.getByText("No medications recorded — tap Edit to add")).toBeVisible();
  await expect(main.getByText("No doctors recorded — tap Edit to add")).toBeVisible();
  await expect(main.getByText("Not recorded", { exact: true }).first()).toBeVisible();
  await expect(main.getByText("No emergency contacts recorded — tap Edit to add")).toBeVisible();

  const viewer = await addViewer(browser, circleId);
  await viewer.page.goto(cardUrl(id));
  await drawn(viewer.page);
  await expect(viewer.page.getByText("No allergies recorded", { exact: true })).toBeVisible();
  await expect(viewer.page.getByText(/tap Edit/)).toHaveCount(0);
  await viewer.context.close();
});

test("offline, the card stays on screen with when it was last synced", async ({
  page,
  context,
}) => {
  const adminId = await signIn(page);
  const { id } = await sampleFamily(adminId);
  await page.goto(cardUrl(id));
  await expect(page.getByText(/Last synced/)).toHaveCount(0);
  await context.setOffline(true);
  await expect(
    page.getByText(/You’re offline\. Last synced .+\d{1,2}:\d{2}\s?[AP]M\./),
  ).toBeVisible();
  await expect(sectionLabels(page)).toHaveText(NINE);
  await context.setOffline(false);
  await expect(page.getByText(/Last synced/)).toHaveCount(0);
});

const section = (page: Page, name: string) =>
  page.locator("section", { has: page.getByRole("heading", { name, exact: true }) });

test("each section saves on its own, and says what happened", async ({ page }) => {
  const adminId = await signIn(page);
  const { id } = await sampleFamily(adminId);
  await page.goto(cardUrl(id));
  await page.getByRole("link", { name: "Edit" }).click();
  await expect(page).toHaveURL(`${cardUrl(id)}/edit`);

  const doctors = section(page, "Doctors");
  const save = doctors.getByRole("button", { name: "Save Doctors" });
  await expect(save).toBeDisabled();
  await expect(doctors.getByText("Unsaved changes")).toHaveCount(0);

  const afterHours = doctors.getByLabel("After-hours phone").nth(1);
  await afterHours.fill("555-01");
  await expect(doctors.getByText("Unsaved changes")).toBeVisible();
  await expect(save).toBeEnabled();
  await save.click();
  await expect(doctors.getByText("Enter a 10-digit phone number.")).toBeVisible();
  await expect(afterHours).toHaveValue("555-01");

  // Something typed in another section is not sent with the doctors.
  const conditions = section(page, "Conditions");
  await conditions.getByLabel("Condition 1").fill("Diabetes, diet controlled");
  await afterHours.fill("(213) 555-0199");
  await save.click();
  await expect(doctors.getByText("Saved ✓")).toBeVisible();
  await expect(doctors.getByText("Unsaved changes")).toHaveCount(0);
  await expect(conditions.getByText("Unsaved changes")).toBeVisible();
  const [lee] = await sql(
    "select after_hours_phone from doctors where parent_id = $1 and name = 'Dr. Lee'",
    [id],
  );
  expect(lee.after_hours_phone).toBe("+12135550199");
  const [condition] = await sql("select name from conditions where parent_id = $1", [id]);
  expect(condition.name).toBe("Type 2 diabetes");

  // Leaving with Conditions unsaved asks first.
  await page.getByRole("link", { name: "‹ Card" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("You have unsaved changes in Conditions.")).toBeVisible();
  await dialog.getByRole("button", { name: "Keep editing" }).click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(`${cardUrl(id)}/edit`);
  await expect(conditions.getByLabel("Condition 1")).toHaveValue("Diabetes, diet controlled");

  await page.getByRole("link", { name: "‹ Card" }).click();
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page).toHaveURL(cardUrl(id));
  await expect(page.getByText("Diabetes, diet controlled")).toBeVisible();
  await expect(page.getByRole("link", { name: /Call Dr\. Lee — after hours/ })).toBeVisible();
});

test("discarding unsaved changes leaves the card as it was", async ({ page }) => {
  const adminId = await signIn(page);
  const { id } = await sampleFamily(adminId);
  await page.goto(`${cardUrl(id)}/edit`);
  await section(page, "Pharmacy & Hospital").getByLabel("Preferred hospital").fill("General");
  await section(page, "Allergies").getByLabel("Reaction").fill("Swelling");
  await page.getByRole("link", { name: "‹ Card" }).click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByText("You have unsaved changes in Allergies and Pharmacy & Hospital."),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Discard" }).click();
  await expect(page).toHaveURL(cardUrl(id));
  await expect(page.getByText("St. Mary’s Hospital")).toBeVisible();
  await expect(page.getByText("Reaction: Hives")).toBeVisible();
});

test("removing a row asks first, naming it", async ({ page }) => {
  const adminId = await signIn(page);
  const { id } = await sampleFamily(adminId);
  await page.goto(`${cardUrl(id)}/edit`);
  const doctors = section(page, "Doctors");
  await doctors.getByRole("button", { name: "Remove doctor" }).first().click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Remove Dr. Patel?")).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect(await sql("select id from doctors where parent_id = $1", [id])).toHaveLength(2);

  await doctors.getByRole("button", { name: "Remove doctor" }).first().click();
  await dialog.getByRole("button", { name: "Remove Dr. Patel" }).click();
  await expect(dialog).toBeHidden();
  await expect(doctors.getByLabel("Doctor’s name")).toHaveCount(1);
  await expect(doctors.getByLabel("Doctor’s name")).toHaveValue("Dr. Lee");
  expect(await sql("select name from doctors where parent_id = $1", [id])).toEqual([
    { name: "Dr. Lee" },
  ]);

  // A new row that was never saved just goes.
  await section(page, "Conditions").getByRole("button", { name: "Add a condition" }).click();
  await section(page, "Conditions")
    .getByRole("button", { name: "Remove condition" })
    .nth(1)
    .click();
  await expect(dialog).toBeHidden();
  await expect(section(page, "Conditions").getByText("Unsaved changes")).toHaveCount(0);
});

test("contacts are added and reordered in calling order", async ({ page }) => {
  const adminId = await signIn(page);
  const { id } = await sampleFamily(adminId);
  await page.goto(`${cardUrl(id)}/edit`);
  const contacts = section(page, "Emergency contacts");
  await contacts.getByRole("button", { name: "Add a contact" }).click();
  await contacts.getByLabel("Name").nth(2).fill("Ana");
  await contacts.getByLabel("Relationship").nth(2).fill("cousin");
  await contacts.getByLabel("Phone").nth(2).fill("213 555 0120");
  await contacts.getByRole("button", { name: "Move up" }).nth(1).click();
  await contacts.getByRole("button", { name: "Save Emergency contacts" }).click();
  await expect(contacts.getByText("Saved ✓")).toBeVisible();
  await page.goto(cardUrl(id));
  await expect(page.locator('main ol a[href^="tel:"]')).toHaveText([
    /1\. Call Sarah/,
    /2\. Call Ana \(cousin\)/,
    /3\. Call Tom/,
  ]);
});

test("offline, Save is blocked and says why; nothing is queued", async ({ page, context }) => {
  const adminId = await signIn(page);
  const { id } = await sampleFamily(adminId);
  await page.goto(`${cardUrl(id)}/edit`);
  const directives = section(page, "Directives");
  await directives.getByLabel("Health care proxy").fill("Tom Ellis");
  await context.setOffline(true);
  await expect(
    directives.getByText(
      "You’re offline, so saving is paused. Your changes stay here until you’re connected.",
    ),
  ).toBeVisible();
  await expect(directives.getByRole("button", { name: "Save Directives" })).toBeDisabled();
  await expect(directives.getByLabel("Health care proxy")).toHaveValue("Tom Ellis");
  await page.waitForTimeout(500);
  await context.setOffline(false);
  const [still] = await sql("select proxy_name from parents where id = $1", [id]);
  expect(still.proxy_name).toBe("Sarah Ellis");
  await directives.getByRole("button", { name: "Save Directives" }).click();
  await expect(directives.getByText("Saved ✓")).toBeVisible();
  const [saved] = await sql("select proxy_name from parents where id = $1", [id]);
  expect(saved.proxy_name).toBe("Tom Ellis");
});

test("a failed save keeps the input, with its reason", async ({ page }) => {
  const adminId = await signIn(page);
  const { id } = await sampleFamily(adminId);
  await page.goto(`${cardUrl(id)}/edit`);
  const conditions = section(page, "Conditions");
  await conditions.getByLabel("Condition 1").fill("Asthma");
  await page.route(/\/conditions\/[0-9a-f-]{36}$/, (route) => route.fulfill({ status: 500 }));
  await conditions.getByRole("button", { name: "Save Conditions" }).click();
  await expect(
    conditions.getByText(
      "We couldn’t save this just now. Everything you typed is still here — please try again.",
    ),
  ).toBeVisible();
  await expect(conditions.getByLabel("Condition 1")).toHaveValue("Asthma");
  await expect(conditions.getByText("Unsaved changes")).toBeVisible();
  await page.unroute(/\/conditions\/[0-9a-f-]{36}$/);
  await conditions.getByRole("button", { name: "Save Conditions" }).click();
  await expect(conditions.getByText("Saved ✓")).toBeVisible();
});

test("Print opens the card as a PDF for any member; the JSON export is for Admins", async ({
  page,
  browser,
}) => {
  const adminId = await signIn(page);
  const { id, circleId } = await sampleFamily(adminId);
  await page.goto(cardUrl(id));
  await drawn(page);
  const href = (await page.getByRole("link", { name: "Print" }).getAttribute("href"))!;
  const pdf = await page.request.get(href);
  expect(pdf.status()).toBe(200);
  expect(pdf.headers()["content-type"]).toBe("application/pdf");
  expect((await pdf.body()).subarray(0, 5).toString()).toBe("%PDF-");

  const exported = await page.request.get(`/api/v1/parents/${id}/export.json`);
  expect(exported.status()).toBe(200);
  expect(exported.headers()["content-disposition"]).toMatch(/^attachment; filename=".+\.json"$/);
  const text = await exported.text();
  expect(text).not.toMatch(/hash"\s*:/i);
  const data = JSON.parse(text);
  expect(data.parent.fullName).toBe("Margaret Ellis");
  // The stopped medication is in the export, though not on the card.
  expect(data.medications.map((m: { name: string }) => m.name).sort()).toEqual([
    "Metformin",
    "Old pill",
  ]);

  const viewer = await addViewer(browser, circleId);
  await viewer.page.goto(cardUrl(id));
  await drawn(viewer.page);
  await viewer.page.getByRole("link", { name: "Print" }).waitFor();
  expect((await viewer.page.request.get(href)).status()).toBe(200);
  expect((await viewer.page.request.get(`/api/v1/parents/${id}/export.json`)).status()).toBe(403);
  await viewer.context.close();
});
