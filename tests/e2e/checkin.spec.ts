import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { OUTBOX } from "./env";
import { signIn, sql } from "./family";

test.use({ viewport: { width: 390, height: 844 }, timezoneId: "America/Denver" });

/** Margaret, checking in at 9:00 with 2 hours' grace, in whichever zones a test needs. */
async function family(
  adminId: string,
  { seniorTimezone = null as string | null, setupTimezone = null as string | null } = {},
) {
  await sql("update users set display_name = 'Sarah' where id = $1", [adminId]);
  const [parent] = await sql(
    `insert into parents (full_name, date_of_birth, primary_language, checkin_time, grace_minutes,
       senior_timezone, setup_timezone, phone)
     values ('Margaret Ellis', '1948-03-04', 'English', '09:00', 120, $1, $2, '+12135550190')
     returning id`,
    [seniorTimezone, setupTimezone],
  );
  const [circle] = await sql("insert into circles (parent_id) values ($1) returning id", [
    parent.id,
  ]);
  await sql(
    "insert into memberships (circle_id, user_id, role, status) values ($1, $2, 'admin', 'active')",
    [circle.id, adminId],
  );
  await sql("insert into memberships (circle_id, role, status) values ($1, 'senior', 'active')", [
    circle.id,
  ]);
  return { id: parent.id as string, circleId: circle.id as string };
}

const settingsUrl = (id: string) => `/dashboard/parents/${id}/checkin`;
async function drawn(page: Page) {
  await expect(page.getByRole("heading", { name: "Daily check-in" })).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "Miss alerts", exact: true })).toBeVisible();
}
const parentRow = async (id: string) =>
  (await sql("select * from parents where id = $1", [id]))[0] as Record<string, unknown>;

test("each control saves itself and says what it means", async ({ page }) => {
  const { id } = await family(await signIn(page));
  await page.goto(settingsUrl(id));
  await drawn(page);
  await expect(
    page.getByText("If there’s no check-in by 11:00 AM, the people below are told."),
  ).toBeVisible();

  const time = page.getByLabel(/^Check-in time/);
  await time.fill("08:30");
  await time.blur();
  const schedule = page.getByRole("region", { name: "Schedule" });
  await expect(schedule.getByText("Saved ✓")).toBeVisible();
  await expect(page.getByText("Margaret’s check-in is at 8:30 AM, Margaret’s time.")).toBeVisible();
  expect((await parentRow(id)).checkin_time).toBe("08:30:00");
  // With no zone from Margaret's phone yet, the zone of the browser that set it is kept.
  expect((await parentRow(id)).setup_timezone).toBe("America/Denver");

  await page.getByText("4 hours", { exact: true }).click();
  await expect(
    page.getByText("If there’s no check-in by 12:30 PM, the people below are told."),
  ).toBeVisible();
  await expect.poll(async () => (await parentRow(id)).grace_minutes).toBe(240);

  await page.getByLabel("Send a text with a link to tap, and the link page").uncheck();
  await expect(page.getByText("No text. Margaret checks in from the link page.")).toBeVisible();
  await expect.poll(async () => (await parentRow(id)).sms_prompt_enabled).toBe(false);

  const changes = await sql(
    "select count(*)::int as n from audit_log where parent_id = $1 and action = 'checkin.settings_changed'",
    [id],
  );
  expect(changes[0].n).toBe(3);
});

test("turning miss alerts off asks first, with what it means", async ({ page }) => {
  const { id } = await family(await signIn(page));
  await page.goto(settingsUrl(id));
  await drawn(page);
  // The box stays ticked while the dialog asks.
  await page.getByRole("checkbox", { name: "Miss alerts", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(
    "If Margaret misses a check-in, nobody will be told — not you, not the family, not the emergency contacts. Turn off miss alerts?",
  );
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("checkbox", { name: "Miss alerts", exact: true })).toBeChecked();
  expect((await parentRow(id)).miss_alerts_enabled).toBe(true);

  // The box stays ticked while the dialog asks.
  await page.getByRole("checkbox", { name: "Miss alerts", exact: true }).click();
  await dialog.getByRole("button", { name: "Turn off alerts" }).click();
  await expect(page.getByRole("checkbox", { name: "Miss alerts", exact: true })).not.toBeChecked();
  await expect(
    page.getByText("If Margaret misses a check-in, nobody will be told.", { exact: true }),
  ).toBeVisible();
  await expect.poll(async () => (await parentRow(id)).miss_alerts_enabled).toBe(false);
  await expect(page.getByText("Sarah won’t be told: miss alerts are off.")).toBeVisible();
});

test("a failed save puts the value back, and says so", async ({ page }) => {
  const { id } = await family(await signIn(page));
  await page.goto(settingsUrl(id));
  await drawn(page);
  await page.route(/\/checkin-settings$/, (route) =>
    route.request().method() === "PATCH" ? route.fulfill({ status: 500 }) : route.continue(),
  );
  await page.getByText("1 hour", { exact: true }).click();
  await expect(
    page.getByText("That didn’t save. It’s back to 2 hours. Please try again."),
  ).toBeVisible();
  await expect(page.getByRole("radio", { name: "2 hours" })).toBeChecked();
  expect((await parentRow(id)).grace_minutes).toBe(120);
});

test("the alert matrix: switching off the only way to reach anyone asks first", async ({
  page,
}) => {
  const { id } = await family(await signIn(page));
  await page.goto(settingsUrl(id));
  await drawn(page);
  const sarah = page.locator("div", { has: page.getByText("(you)") }).last();
  await expect(
    sarah.getByText(
      "Sarah will get an email if there’s no check-in by 11:00 AM. Texts need a phone number.",
    ),
  ).toBeVisible();

  // Email is Sarah's only way, so turning it off asks first; Cancel keeps it.
  await sarah.getByLabel("Email").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("If Margaret misses a check-in, nobody will be told.");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(sarah.getByLabel("Email")).toBeChecked();

  // With her phone added, texts reach her too.
  await sarah.getByLabel("Your phone, for alert texts").fill("(213) 555-0123");
  await sarah.getByRole("button", { name: "Save your phone" }).click();
  await expect(
    sarah.getByText("Sarah will get a text and an email if there’s no check-in by 11:00 AM."),
  ).toBeVisible();
  await sarah.getByLabel("Email").uncheck();
  await expect(dialog).toBeHidden();
  await expect(
    sarah.getByText("Sarah will get a text if there’s no check-in by 11:00 AM."),
  ).toBeVisible();
  await expect
    .poll(
      async () =>
        (
          await sql(
            "select enabled from notification_preferences np join memberships m on m.id = np.membership_id join circles c on c.id = m.circle_id where c.parent_id = $1 and np.channel = 'email'",
            [id],
          )
        )[0]?.enabled,
    )
    .toBe(false);
});

test("times follow Margaret's phone, and say so when yours differs (Q7)", async ({ page }) => {
  const { id } = await family(await signIn(page), { seniorTimezone: "America/New_York" });
  await page.goto(settingsUrl(id));
  await drawn(page);
  await expect(
    page.getByText(
      "Times here are Margaret’s time (America/New_York). Your device is on America/Denver.",
    ),
  ).toBeVisible();
  await expect(page.getByLabel("Check-in time (Margaret’s time, America/New_York)")).toBeVisible();
});

test("a test alert goes to you only, marked as a test", async ({ page }) => {
  const { id } = await family(await signIn(page));
  const [me] = await sql(
    "select u.email from users u join memberships m on m.user_id = u.id join circles c on c.id = m.circle_id where c.parent_id = $1",
    [id],
  );
  await page.goto(settingsUrl(id));
  await drawn(page);
  await page.getByRole("button", { name: "Send a test alert" }).click();
  await expect(
    page.getByText(
      "Sent a test email to you, and nobody else. Add your phone above to test texts too.",
    ),
  ).toBeVisible();
  const mail = readdirSync(OUTBOX)
    .map(
      (file) =>
        JSON.parse(readFileSync(path.join(OUTBOX, file), "utf8")) as {
          to: string;
          subject: string;
        },
    )
    .filter((m) => m.to === me.email && m.subject.startsWith("[TEST]"));
  expect(mail.map((m) => m.subject)).toEqual(["[TEST] No check-in from Margaret today"]);
});

test("a Viewer sees the settings but can change nothing", async ({ page, browser }) => {
  const { id, circleId } = await family(await signIn(page));
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const viewer = await context.newPage();
  const viewerId = await signIn(viewer);
  await sql(
    "insert into memberships (circle_id, user_id, role, status) values ($1, $2, 'viewer', 'active')",
    [circleId, viewerId],
  );
  await viewer.goto(settingsUrl(id));
  await drawn(viewer);
  await expect(viewer.getByRole("checkbox", { name: "Miss alerts", exact: true })).toBeDisabled();
  await expect(viewer.getByLabel(/^Check-in time/)).toBeDisabled();
  await expect(viewer.getByRole("button", { name: "Send a test alert" })).toHaveCount(0);
  await context.close();
});
