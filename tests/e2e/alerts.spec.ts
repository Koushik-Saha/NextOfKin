import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { CRON_SECRET, OUTBOX, SMS_OUTBOX } from "./env";
import { signIn, sql } from "./family";

test.use({ viewport: { width: 390, height: 844 }, timezoneId: "America/Denver" });

const freshPhone = () => `+1${randomInt(2_000_000_000, 10_000_000_000)}`;

type Message = { to: string; body?: string; subject?: string; text?: string };
const read = (folder: string) =>
  (existsSync(folder) ? readdirSync(folder).sort() : []).map(
    (file) => JSON.parse(readFileSync(path.join(folder, file), "utf8")) as Message,
  );
const textsTo = (phone: string) =>
  read(SMS_OUTBOX)
    .filter((m) => m.to === phone)
    .map((m) => m.body!);
const emailsTo = (email: string) =>
  read(OUTBOX)
    .filter((m) => m.to === email)
    .map((m) => m.subject!);

/**
 * Margaret missed today: due two hours and a minute ago with 2 hours' grace. Sarah and Tom are
 * Admins, Ana a contact who is told, and Margaret has her personal link.
 */
async function missedDay(page: Page, browser: Browser) {
  const sarahId = await signIn(page);
  const sarahPhone = freshPhone();
  await sql("update users set display_name = 'Sarah', phone = $2 where id = $1", [
    sarahId,
    sarahPhone,
  ]);
  const token = randomBytes(32).toString("base64url");
  const [parent] = await sql(
    `insert into parents (full_name, date_of_birth, primary_language, phone, checkin_time,
       grace_minutes, senior_timezone)
     values ('Margaret Ellis', '1948-03-04', 'English', $1, '09:00', 120, 'America/Denver')
     returning id`,
    [freshPhone()],
  );
  const id = parent.id as string;
  const [circle] = await sql("insert into circles (parent_id) values ($1) returning id", [id]);
  await sql(
    "insert into memberships (circle_id, user_id, role, status) values ($1, $2, 'admin', 'active')",
    [circle.id, sarahId],
  );
  await sql(
    "insert into memberships (circle_id, role, status, link_token_hash) values ($1, 'senior', 'active', $2)",
    [circle.id, createHash("sha256").update(`senior-link:${token}`).digest("base64url")],
  );
  const anaPhone = freshPhone();
  const anaEmail = `ana-${randomUUID()}@example.com`;
  await sql(
    `insert into emergency_contacts (parent_id, name, relationship, phone, email, call_order, notify_on_miss)
     values ($1, 'Ana', 'neighbor', $2, $3, 1, true)`,
    [id, anaPhone, anaEmail],
  );
  const [day] = await sql(
    `insert into checkins (parent_id, local_date, due_at, grace_ends_at, time_zone)
     values ($1, (now() at time zone 'America/Denver')::date, now() - interval '121 minutes',
       now() - interval '1 minute', 'America/Denver') returning id`,
    [id],
  );

  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const tom = await context.newPage();
  const tomId = await signIn(tom);
  await sql("update users set display_name = 'Tom' where id = $1", [tomId]);
  await sql(
    "insert into memberships (circle_id, user_id, role, status) values ($1, $2, 'admin', 'active')",
    [circle.id, tomId],
  );
  return {
    id,
    checkinId: day.id as string,
    token,
    sarahPhone,
    anaPhone,
    anaEmail,
    tom,
    context,
    circleId: circle.id as string,
  };
}

/** The cron's call: the whole sweep, with the job secret. */
async function sweep(page: Page) {
  const response = await page.request.post("/api/v1/jobs/checkin-sweep", {
    headers: { "x-cron-secret": CRON_SECRET },
  });
  expect(response.status()).toBe(200);
}

const alertUrl = (f: { id: string; checkinId: string }) =>
  `/dashboard/parents/${f.id}/alerts/${f.checkinId}`;
const FACTS =
  /^No check-in from Margaret today\. Due \d{1,2}:\d{2} (AM|PM), grace ended \d{1,2}:\d{2} (AM|PM)\./;

test("a missed day: told by text and email, banner, one person takes it on, then resolved", async ({
  page,
  browser,
}) => {
  const f = await missedDay(page, browser);
  await sweep(page);
  await sweep(page);

  // Texts to Sarah and Ana, once each; Sarah's has the link, Ana's has Margaret's number.
  expect(textsTo(f.sarahPhone)).toHaveLength(1);
  expect(textsTo(f.sarahPhone)[0]).toMatch(FACTS);
  expect(textsTo(f.sarahPhone)[0]).toContain(alertUrl(f));
  expect(textsTo(f.anaPhone)).toHaveLength(1);
  expect(textsTo(f.anaPhone)[0]).toMatch(/Margaret’s phone: \+1\d{10}\.$/);
  expect(emailsTo(f.anaEmail)).toEqual(["No check-in from Margaret today"]);

  // The dashboard banner: facts, Call / Mark resolved / View card, and no way to dismiss it.
  await page.goto("/dashboard");
  const banner = page.getByRole("alert").filter({ hasText: "No check-in from Margaret today" });
  await expect(banner).toBeVisible();
  await expect(banner.getByRole("link", { name: "Call Margaret" })).toHaveAttribute(
    "href",
    /^tel:/,
  );
  await expect(banner.getByRole("link", { name: "Mark resolved" })).toBeVisible();
  await expect(banner.getByRole("link", { name: "View card" })).toBeVisible();
  await expect(banner.getByRole("button", { name: "Dismiss" })).toHaveCount(0);

  // Tom takes it on.
  await f.tom.goto(alertUrl(f));
  await expect(
    f.tom.getByRole("heading", { name: "No check-in from Margaret today" }),
  ).toBeVisible();
  await expect(f.tom.getByRole("link", { name: "Call Margaret now" })).toHaveAttribute(
    "href",
    /^tel:/,
  );
  await expect(f.tom.getByRole("link", { name: "Call Ana (neighbor)" })).toBeVisible();
  await expect(f.tom.getByRole("region", { name: "Who else was told" })).toContainText(
    "Sarah — text, email",
  );
  await f.tom.getByRole("button", { name: "I’m handling this" }).click();
  await expect(f.tom.getByText(/^You’re handling this — since/)).toBeVisible();

  // Sarah sees that, and her actions collapse to the card.
  await page.goto(alertUrl(f));
  await expect(
    page.getByText(/^Tom is handling this — since \d{1,2}:\d{2} (AM|PM)\.$/),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Mark resolved" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "View emergency card" })).toBeVisible();

  // Resolving needs what happened.
  await f.tom.getByRole("button", { name: "Mark resolved" }).click();
  await expect(f.tom.getByText("Please choose what happened.")).toBeVisible();
  await f.tom.getByText("Reached Margaret by phone").click();
  await f.tom.getByLabel("Note (optional)").fill("In the garden.");
  await f.tom.getByRole("button", { name: "Mark resolved" }).click();
  await expect(f.tom.getByText(/^Resolved by Tom at /)).toBeVisible();
  await expect(f.tom.getByText("“In the garden.”")).toBeVisible();

  await expect
    .poll(() => textsTo(f.anaPhone).at(-1))
    .toBe(
      "Update: Margaret is okay. Tom marked the missed check-in resolved: Reached Margaret by phone. Note: In the garden.",
    );
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { name: "Margaret Ellis" })).toBeVisible();
  await expect(page.getByText("No check-in from Margaret today")).toHaveCount(0);
  await f.context.close();
});

test("offline, Mark resolved waits on screen and goes once back online", async ({
  page,
  browser,
}) => {
  const f = await missedDay(page, browser);
  await sweep(page);
  await page.goto(alertUrl(f));
  await expect(page.getByRole("button", { name: "Mark resolved" })).toBeVisible();
  await page.getByText("Neighbor checked").click();
  await page.context().setOffline(true);
  // Call still works offline: it is only a tel: link.
  await expect(page.getByRole("link", { name: "Call Margaret now" })).toHaveAttribute(
    "href",
    /^tel:/,
  );
  await page.getByRole("button", { name: "Mark resolved" }).click();
  await expect(
    page.getByText("Will send when you’re back online: Neighbor checked."),
  ).toBeVisible();
  const [before] = await sql("select resolved_at from checkins where id = $1", [f.checkinId]);
  expect(before.resolved_at).toBeNull();

  await page.context().setOffline(false);
  await expect(page.getByText(/^Resolved by Sarah at /)).toBeVisible();
  const [after] = await sql("select resolution from checkins where id = $1", [f.checkinId]);
  expect(after.resolution).toBe("neighbor_checked");
  await f.context.close();
});

test("a late tap closes the alert itself and sends the all-clear", async ({ page, browser }) => {
  const f = await missedDay(page, browser);
  await sweep(page);
  expect(textsTo(f.anaPhone)).toHaveLength(1);

  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const phone = await context.newPage();
  await phone.goto(`/senior/t/${f.token}`);
  await phone.getByRole("button", { name: "I’M OK" }).click();
  await expect(phone.getByText("Done — have a good day, Margaret.")).toBeVisible();

  await expect
    .poll(() => textsTo(f.anaPhone).at(-1))
    .toMatch(
      /^All clear: Margaret checked in late, at \d{1,2}:\d{2} (AM|PM)\. Nothing more to do\.$/,
    );
  expect(textsTo(f.sarahPhone)).toHaveLength(2);
  await page.goto(alertUrl(f));
  await expect(
    page.getByText(
      /^Margaret checked in late, at .*Everyone who was told has been sent the all-clear\.$/,
    ),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Mark resolved" })).toHaveCount(0);
  await page.goto("/dashboard");
  await expect(page.getByText(/^Checked in · /)).toBeVisible();
  await expect(page.getByText("No check-in from Margaret today")).toHaveCount(0);
  await context.close();
  await f.context.close();
});

test("a Viewer is never told, and can only look", async ({ page, browser }) => {
  const f = await missedDay(page, browser);
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const viewer = await context.newPage();
  const viewerId = await signIn(viewer);
  const viewerPhone = freshPhone();
  await sql("update users set phone = $2 where id = $1", [viewerId, viewerPhone]);
  await sql(
    "insert into memberships (circle_id, user_id, role, status) values ($1, $2, 'viewer', 'active')",
    [f.circleId, viewerId],
  );
  await sweep(page);
  expect(textsTo(viewerPhone)).toEqual([]);

  await viewer.goto("/dashboard");
  const banner = viewer.getByRole("alert").filter({ hasText: "No check-in from Margaret today" });
  await expect(banner).toBeVisible();
  await expect(banner.getByRole("link", { name: "Mark resolved" })).toHaveCount(0);
  await viewer.goto(alertUrl(f));
  await expect(
    viewer.getByRole("heading", { name: "No check-in from Margaret today" }),
  ).toBeVisible();
  await expect(viewer.getByRole("button", { name: /Mark resolved|I’m handling this/ })).toHaveCount(
    0,
  );
  await context.close();
  await f.context.close();
});
