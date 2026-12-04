import { expect, test, type Page } from "@playwright/test";
import { signIn, sql } from "./family";

test.use({ viewport: { width: 390, height: 844 }, timezoneId: "America/Denver" });

/** Margaret with one medicine she takes, one she stopped, a doctor and a pharmacy. */
async function family(adminId: string, { meds = true } = {}) {
  await sql("update users set display_name = 'Sarah' where id = $1", [adminId]);
  const [parent] = await sql(
    `insert into parents (full_name, date_of_birth, primary_language, pharmacy_name)
     values ('Margaret Ellis', '1948-03-04', 'English', 'Main St Pharmacy') returning id`,
  );
  const id = parent.id;
  const [circle] = await sql("insert into circles (parent_id) values ($1) returning id", [id]);
  await sql(
    "insert into memberships (circle_id, user_id, role, status) values ($1, $2, 'admin', 'active')",
    [circle.id, adminId],
  );
  await sql(
    "insert into doctors (parent_id, name, office_phone) values ($1, 'Patel', '+12135550103')",
    [id],
  );
  if (meds) {
    await sql(
      `insert into medications (parent_id, name, dose, schedule, purpose, active, stopped_at)
       values ($1, 'Metformin', '500 mg', 'Morning and night', 'Diabetes', true, null),
              ($1, 'Old pill', '1 mg', 'Morning', null, false, now())`,
      [id],
    );
    await sql(
      "insert into audit_log (parent_id, actor_user_id, action) values ($1, $2, 'medication.added')",
      [id, adminId],
    );
  }
  return { id, circleId: circle.id as string };
}

const medsUrl = (id: string) => `/dashboard/parents/${id}/medications`;
/** The page is really drawn and running, so "there is no button" is true for the right reason. */
async function drawn(page: Page) {
  await expect(page.getByRole("link", { name: "‹ Card" })).toBeVisible();
  await expect(page.getByText(/^Filled at:/)).toBeVisible();
}
const row = (page: Page, title: string) => page.getByRole("button", { name: new RegExp(title) });
const cardMeds = async (id: string) =>
  (
    await sql<{ name: string }>(
      "select name from medications where parent_id = $1 and active order by created_at",
      [id],
    )
  ).map((m) => m.name);

test("the list: active rows, the pharmacy line, Last updated, and a collapsed No longer taking", async ({
  page,
}) => {
  const { id } = await family(await signIn(page));
  await page.goto(medsUrl(id));
  await drawn(page);
  await expect(page.getByText(/^Last updated [A-Z][a-z]{2} \d{1,2} by Sarah$/)).toBeVisible();
  await expect(page.getByText("Filled at: Main St Pharmacy — edit in Profile")).toBeVisible();
  await expect(page.getByRole("link", { name: "edit in Profile" })).toHaveAttribute(
    "href",
    `/dashboard/parents/${id}/card/edit#pharmacy`,
  );
  const active = page.getByRole("list", { name: "Medications" });
  await expect(active.getByRole("listitem")).toHaveCount(1);
  await expect(row(page, "Metformin — 500 mg")).toContainText("Morning and night · Diabetes");

  // Collapsed, but there: never hidden.
  const summary = page.getByText("No longer taking (1)");
  await expect(summary).toBeVisible();
  await expect(page.getByText("Old pill — 1 mg")).toBeHidden();
  await summary.click();
  const history = page.getByRole("list", { name: "No longer taking" });
  await expect(history.getByText("Old pill — 1 mg")).toBeVisible();
  await expect(history.getByText("Inactive")).toBeVisible();
  await expect(history.getByText(/^Stopped [A-Z][a-z]{2} \d{1,2}$/)).toBeVisible();

  // The pharmacy line follows the parent's own field: change it there, and it changes here.
  await sql("update parents set pharmacy_name = 'Elm Drugs' where id = $1", [id]);
  await page.reload();
  await expect(page.getByText("Filled at: Elm Drugs — edit in Profile")).toBeVisible();
});

test("add, edit, stop and reactivate; the card follows each at once", async ({ page }) => {
  const { id } = await family(await signIn(page));
  await page.goto(medsUrl(id));
  await drawn(page);

  await page.getByRole("button", { name: "Add medication" }).click();
  const form = page.getByRole("group", { name: "Add a medication" });
  await form.getByLabel("Medicine").fill("Lisinopril");
  await form.getByLabel("Dose").fill("10 mg");
  await form.getByLabel("When it’s taken").fill("Morning");
  await form.getByLabel("Times (optional)").fill("20:00");
  await form.getByRole("button", { name: "Add time" }).click();
  await form.getByLabel("Times (optional)").fill("08:00");
  await form.getByRole("button", { name: "Add time" }).click();
  await expect(form.getByRole("list", { name: "Times" }).getByRole("listitem")).toHaveText([
    "8:00 AM",
    "8:00 PM",
  ]);
  await form.getByRole("button", { name: "Remove 8:00 PM" }).click();
  await form.getByLabel("Prescribed by").selectOption({ label: "Patel" });
  await form.getByLabel("What it’s for").fill("Blood pressure");
  await form.getByRole("button", { name: "Add medication" }).click();

  await expect(row(page, "Lisinopril — 10 mg")).toContainText(
    "Morning (8:00 AM) · Blood pressure · Dr. Patel",
  );
  const [added] = await sql<{ times: string[]; doctor_id: string | null }>(
    "select times, doctor_id from medications where parent_id = $1 and name = 'Lisinopril'",
    [id],
  );
  expect(added.times).toEqual(["08:00"]);
  expect(added.doctor_id).not.toBeNull();
  expect(await cardMeds(id)).toEqual(["Metformin", "Lisinopril"]);

  // Edit: the same form, filled in.
  const stampBefore = await sql<{ t: Date }>(
    "select max(updated_at) as t from medications where parent_id = $1",
    [id],
  );
  await row(page, "Lisinopril — 10 mg").click();
  const edit = page.getByRole("group", { name: "Change Lisinopril" });
  await expect(edit.getByLabel("Dose")).toHaveValue("10 mg");
  await edit.getByLabel("Dose").fill("20 mg");
  await edit.getByRole("button", { name: "Save medication" }).click();
  await expect(row(page, "Lisinopril — 20 mg")).toBeVisible();
  const stampAfter = await sql<{ t: Date }>(
    "select max(updated_at) as t from medications where parent_id = $1",
    [id],
  );
  expect(stampAfter[0].t.getTime()).toBeGreaterThan(stampBefore[0].t.getTime());

  // Stop: asks first, in plain words, and the card drops it.
  await page.getByRole("button", { name: "Stop Lisinopril" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(
    "Stop showing Lisinopril? It stays in history and won’t appear on the card.",
  );
  await dialog.getByRole("button", { name: "Stop Lisinopril" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("list", { name: "Medications" }).getByText(/Lisinopril/)).toHaveCount(
    0,
  );
  expect(await cardMeds(id)).toEqual(["Metformin"]);
  await page.goto(`/dashboard/parents/${id}/card`);
  await expect(page.getByText("Medications (1)")).toBeVisible();
  await expect(page.getByText("Lisinopril")).toBeHidden();

  // Reactivate from the history.
  await page.goto(medsUrl(id));
  await drawn(page);
  await page.getByText("No longer taking (2)").click();
  await page.getByRole("button", { name: "Reactivate Lisinopril" }).click();
  await expect(row(page, "Lisinopril — 20 mg")).toBeVisible();
  expect(await cardMeds(id)).toEqual(["Metformin", "Lisinopril"]);
  await page.goto(`/dashboard/parents/${id}/card`);
  await expect(page.getByText("Medications (2)")).toBeVisible();
  // Never deleted: every row is still there.
  const [all] = await sql("select count(*)::text as n from medications where parent_id = $1", [id]);
  expect(all.n).toBe("3");
});

test("a duplicate name warns with Continue, and can open the one already there", async ({
  page,
}) => {
  const { id } = await family(await signIn(page));
  await page.goto(medsUrl(id));
  await drawn(page);
  await page.getByRole("button", { name: "Add medication" }).click();
  const form = page.getByRole("group", { name: "Add a medication" });
  await form.getByLabel("Medicine").fill("metformin");
  await form.getByLabel("Dose").fill("1000 mg");
  await form.getByLabel("When it’s taken").fill("Night");
  await form.getByRole("button", { name: "Add medication" }).click();
  await expect(
    form.getByText("Metformin is already on the list — edit that one instead?"),
  ).toBeVisible();
  expect(await cardMeds(id)).toEqual(["Metformin"]);

  // "Edit Metformin" opens the one on the list instead.
  await form.getByRole("button", { name: "Edit Metformin" }).click();
  const existing = page.getByRole("group", { name: "Change Metformin" });
  await expect(existing.getByLabel("Dose")).toHaveValue("500 mg");
  await existing.getByRole("button", { name: "Cancel" }).click();

  // A warning, not a block: Continue saves the second one.
  await page.getByRole("button", { name: "Add medication" }).click();
  await form.getByLabel("Medicine").fill("Metformin");
  await form.getByLabel("Dose").fill("1000 mg");
  await form.getByLabel("When it’s taken").fill("Night");
  await form.getByRole("button", { name: "Add medication" }).click();
  await form.getByRole("button", { name: "Continue" }).click();
  await expect(row(page, "Metformin — 1000 mg")).toBeVisible();
  expect(await cardMeds(id)).toEqual(["Metformin", "Metformin"]);
});

test("empty: one sentence and Add, plus No regular medications for the card", async ({ page }) => {
  const { id } = await family(await signIn(page), { meds: false });
  await page.goto(medsUrl(id));
  await drawn(page);
  await expect(page.getByText("No medications yet — add the first one.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Add medication" })).toBeVisible();
  await page.getByLabel("No regular medications").check();
  await expect(page.getByText("The emergency card says “No regular medications”.")).toBeVisible();
  // The box ticks at once; the saved value follows a moment later.
  await expect
    .poll(async () => {
      const [parent] = await sql<{ no_regular_meds: boolean }>(
        "select no_regular_meds from parents where id = $1",
        [id],
      );
      return parent.no_regular_meds;
    })
    .toBe(true);
  await expect(page.getByLabel("No regular medications")).toBeEnabled();
  await page.goto(`/dashboard/parents/${id}/card`);
  await expect(page.getByText("No regular medications")).toBeVisible();
});

test("offline, the list stays readable and every change is blocked with the reason", async ({
  page,
  context,
}) => {
  const { id } = await family(await signIn(page));
  await page.goto(medsUrl(id));
  await drawn(page);
  await page.getByRole("button", { name: "Add medication" }).click();
  const form = page.getByRole("group", { name: "Add a medication" });
  await form.getByLabel("Medicine").fill("Lisinopril");

  await context.setOffline(true);
  await expect(
    page.getByText(
      "You’re offline. You can read the list, but adding and changing medications is paused until you’re connected.",
    ),
  ).toBeVisible();
  await expect(form.getByRole("button", { name: "Add medication" })).toBeDisabled();
  await expect(form.getByLabel("Medicine")).toHaveValue("Lisinopril");
  await expect(page.getByRole("button", { name: "Stop Metformin" })).toBeDisabled();
  // Readable, but no longer opens for editing.
  await expect(page.getByText("Metformin — 500 mg")).toBeVisible();
  await expect(row(page, "Metformin — 500 mg")).toHaveCount(0);
  await page.waitForTimeout(500);
  await context.setOffline(false);
  expect(await cardMeds(id)).toEqual(["Metformin"]);
  await expect(form.getByRole("button", { name: "Add medication" })).toBeEnabled();
});

test("a failed save keeps everything typed, with the reason", async ({ page }) => {
  const { id } = await family(await signIn(page));
  await page.goto(medsUrl(id));
  await drawn(page);
  await page.getByRole("button", { name: "Add medication" }).click();
  const form = page.getByRole("group", { name: "Add a medication" });
  await form.getByLabel("Medicine").fill("Lisinopril");
  await form.getByLabel("Dose").fill("10 mg");
  await form.getByLabel("When it’s taken").fill("Morning");
  await page.route(/\/medications$/, (route) =>
    route.request().method() === "POST" ? route.fulfill({ status: 500 }) : route.continue(),
  );
  await form.getByRole("button", { name: "Add medication" }).click();
  await expect(
    form.getByText(
      "We couldn’t save this just now. Everything you typed is still here — please try again.",
    ),
  ).toBeVisible();
  await expect(form.getByLabel("Medicine")).toHaveValue("Lisinopril");
  await expect(form.getByLabel("Dose")).toHaveValue("10 mg");
  await page.unroute(/\/medications$/);
  await form.getByRole("button", { name: "Add medication" }).click();
  await expect(row(page, "Lisinopril — 10 mg")).toBeVisible();
});

test("a Viewer reads the same list with no way to change it", async ({ page, browser }) => {
  const { id, circleId } = await family(await signIn(page));
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const viewer = await context.newPage();
  const viewerId = await signIn(viewer);
  await sql(
    "insert into memberships (circle_id, user_id, role, status) values ($1, $2, 'viewer', 'active')",
    [circleId, viewerId],
  );
  await viewer.goto(medsUrl(id));
  await drawn(viewer);
  await expect(viewer.getByText("Metformin — 500 mg")).toBeVisible();
  await expect(viewer.getByText("Filled at: Main St Pharmacy")).toBeVisible();
  await expect(viewer.getByRole("link", { name: "edit in Profile" })).toHaveCount(0);
  await expect(viewer.getByRole("button", { name: "Add medication" })).toHaveCount(0);
  await expect(viewer.getByRole("button", { name: /^Stop / })).toHaveCount(0);
  await expect(row(viewer, "Metformin — 500 mg")).toHaveCount(0);
  await viewer.getByText("No longer taking (1)").click();
  await expect(viewer.getByRole("button", { name: /^Reactivate / })).toHaveCount(0);
  await context.close();
});

test("the card's edit screen links to Medications", async ({ page }) => {
  const { id } = await family(await signIn(page));
  await page.goto(`/dashboard/parents/${id}/card/edit`);
  await page.getByRole("link", { name: "Go to Medications" }).click();
  await expect(page).toHaveURL(medsUrl(id));
  await expect(page.getByRole("heading", { name: "Medications" })).toBeVisible();
});
