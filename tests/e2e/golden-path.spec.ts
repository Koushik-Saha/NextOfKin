import { randomInt, randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { CLOCK_FILE, CRON_SECRET, OUTBOX, SMS_OUTBOX } from "./env";
import { signIn, signInHere, sql } from "./family";

// Step 21, flow 5: the Phase 4 beta script, end to end in real browsers. The server's clock is
// moved through three days (tests/e2e/fake-clock.cjs): nothing waits for a real 9:00 AM. Texts and
// emails go to the outbox folders; nothing is really sent. This spec runs alone, after the others
// (playwright.config.ts), because it moves the clock for the whole server.

const ZONE = "America/New_York";
test.use({ viewport: { width: 390, height: 844 }, timezoneId: ZONE });
test.setTimeout(300_000);
test.afterEach(() => rmSync(CLOCK_FILE, { force: true }));

const DAY = 86_400_000;

/** The instant of a wall-clock time in New York (right in summer and winter alike). */
function inNewYork(date: string, hhmm: string) {
  const asUtc = Date.parse(`${date}T${hhmm}:00Z`);
  const offsetAt = (instant: number) => {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat("en-US", {
        timeZone: ZONE,
        hourCycle: "h23",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      })
        .formatToParts(new Date(instant))
        .map((p) => [p.type, Number(p.value)]),
    );
    const wall = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
    return wall - Math.floor(instant / 60_000) * 60_000;
  };
  return asUtc - offsetAt(asUtc - offsetAt(asUtc));
}
const newYorkDate = (instant: number) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: ZONE }).format(new Date(instant));

/** Moves the server's clock to `instant`; it runs on from there in real time. */
async function setClock(instant: number) {
  writeFileSync(CLOCK_FILE, String(instant - Date.now()));
  // The server re-reads the file every 25 ms.
  await new Promise((resolve) => setTimeout(resolve, 100));
}

/** The cron's call, with the job secret. */
async function sweep(page: Page) {
  const response = await page.request.post("/api/v1/jobs/checkin-sweep", {
    headers: { "x-cron-secret": CRON_SECRET },
  });
  expect(response.status()).toBe(200);
}

type Message = { to: string; body?: string; subject?: string; text?: string };
const read = (folder: string) =>
  (existsSync(folder) ? readdirSync(folder).sort() : []).map(
    (file) => JSON.parse(readFileSync(path.join(folder, file), "utf8")) as Message,
  );
const textsTo = (phone: string) =>
  read(SMS_OUTBOX)
    .filter((m) => m.to === phone)
    .map((m) => m.body!);
const emailsTo = (email: string) => read(OUTBOX).filter((m) => m.to === email);

/** A US mobile number as typed on a form, and as the app stores it. */
function phoneNumber() {
  const [exchange, line] = [randomInt(200, 1000), randomInt(1000, 10_000)];
  return { typed: `(213) ${exchange}-${line}`, stored: `+1213${exchange}${line}` };
}

const save = (page: Page) => page.getByRole("button", { name: "Save & continue" }).click();
const okButton = (page: Page) => page.getByRole("button", { name: "I’M OK" });

test("the golden path: sign up, set up, invite, check in, miss, handle, resolve, late all-clear", async ({
  page,
  browser,
}) => {
  const margaretPhone = phoneNumber();
  const ana = { phone: phoneNumber(), email: `ana-${randomUUID()}@example.com` };

  // ---- Sign up, and the wizard with one skip ----
  const sarahId = await signIn(page);
  const [sarah] = await sql<{ email: string }>("select email from users where id = $1", [sarahId]);
  await page.getByRole("link", { name: "Add your parent" }).click();
  await page.getByLabel("Full name").fill("Margaret Ellis");
  await page.getByLabel("Date of birth").fill("1948-03-04");
  await page.getByLabel("Primary language").fill("English");
  await save(page);
  await expect(page).toHaveURL(/\/dashboard\/parents\/[0-9a-f-]{36}\/setup\/2$/);
  const parentId = page.url().split("/").at(-3)!;

  // The one skip: medical details, for later.
  await expect(page.getByText("Step 2 of 5 — Medical")).toBeVisible();
  await page.getByRole("link", { name: "Do later" }).click();

  await expect(page.getByText("Step 3 of 5 — Medications")).toBeVisible();
  await page.getByLabel("No regular medications").check();
  await save(page);

  await expect(page.getByText("Step 4 of 5 — Contacts")).toBeVisible();
  await page.getByRole("button", { name: "Add a contact" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Ana");
  await page.getByLabel("Relationship", { exact: true }).fill("neighbor");
  await page.getByLabel("Phone", { exact: true }).fill(ana.phone.typed);
  await page.getByLabel("Email (optional)").fill(ana.email);
  await expect(page.getByLabel("Tell them about a missed check-in")).toBeChecked();
  await save(page);

  // Step 5: invite Tom as a Viewer, the check-in, and Margaret's link.
  await expect(page.getByText("Step 5 of 5 — Family")).toBeVisible();
  await page.getByLabel("Their name").fill("Tom");
  await page.getByText("Viewer", { exact: true }).click();
  await page.getByRole("button", { name: "Create invite link" }).click();
  await expect(page.getByText(/^Invite for Tom\./)).toBeVisible();
  const invite = (await page.getByText(/\/invite\//).innerText()).trim();
  const seniorLink = (await page.getByText(/\/senior\/t\//).innerText()).trim();
  await page.getByLabel("Margaret’s mobile number").fill(margaretPhone.typed);
  await page.getByLabel("Check-in time").fill("09:00");
  await page.getByText("2 hours", { exact: true }).click();
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page).toHaveURL("/dashboard");
  const [settings] = await sql(
    "select checkin_time, grace_minutes::text, phone, setup_timezone from parents where id = $1",
    [parentId],
  );
  expect(settings).toEqual({
    checkin_time: "09:00:00",
    grace_minutes: "120",
    phone: margaretPhone.stored,
    setup_timezone: ZONE,
  });

  // ---- Tom accepts, as a Viewer ----
  const tomContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    timezoneId: ZONE,
  });
  const tom = await tomContext.newPage();
  await tom.goto(new URL(invite).pathname);
  await expect(tom.getByText(/invited you to Margaret’s circle as a Viewer\.$/)).toBeVisible();
  await tom.getByRole("link", { name: "Sign in to accept" }).click();
  await signInHere(tom);
  await tom.getByRole("button", { name: "Accept invite" }).click();
  await expect(tom).toHaveURL("/dashboard");
  await expect(tom.getByRole("heading", { name: "Margaret Ellis" })).toBeVisible();

  // ---- Day 1: the morning text at 9:00, and Margaret taps I'M OK ----
  const day1 = newYorkDate(Date.now() + 2 * DAY);
  const day = (n: number) => newYorkDate(inNewYork(day1, "12:00") + (n - 1) * DAY);
  await setClock(inNewYork(day(1), "08:00"));
  await sweep(page);
  await setClock(inNewYork(day(1), "09:00"));
  await sweep(page);
  expect(textsTo(margaretPhone.stored)).toEqual([
    expect.stringMatching(/^Good morning Margaret — tap to tell your family/),
  ]);

  await setClock(inNewYork(day(1), "09:05"));
  const phoneContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    timezoneId: ZONE,
  });
  const phone = await phoneContext.newPage();
  await phone.goto(new URL(seniorLink).pathname);
  await expect(phone).toHaveURL("/senior/checkin");
  await okButton(phone).click();
  await expect(phone.getByText("Done — have a good day, Margaret.")).toBeVisible();

  // The dashboard shows she checked in.
  await page.goto("/dashboard");
  await expect(page.getByText(/^Checked in · 9:0\d AM$/)).toBeVisible();
  await tom.goto("/dashboard");
  await expect(tom.getByText(/^Checked in · 9:0\d AM$/)).toBeVisible();

  // ---- Day 2: no tap. At 11:00 the alert goes out, and lands on S15 ----
  for (const time of ["08:00", "09:00", "10:59"]) {
    await setClock(inNewYork(day(2), time));
    await sweep(page);
  }
  expect(emailsTo(sarah.email).filter((m) => m.subject?.startsWith("No check-in"))).toEqual([]);
  await setClock(inNewYork(day(2), "11:00"));
  await sweep(page);
  await sweep(page); // a second cron call in the same minute changes nothing
  const missed = emailsTo(sarah.email).filter(
    (m) => m.subject === "No check-in from Margaret today",
  );
  expect(missed).toHaveLength(1);
  expect(textsTo(ana.phone.stored)).toEqual([
    `No check-in from Margaret today. Due 9:00 AM, grace ended 11:00 AM. Margaret’s phone: ${margaretPhone.stored}.`,
  ]);
  // Sarah opens the link in her email: S15.
  const s15 = /http\S+\/alerts\/[0-9a-f-]{36}/.exec(missed[0].text!)![0];
  await setClock(inNewYork(day(2), "11:04"));
  await page.goto(new URL(s15).pathname);
  await expect(
    page.getByRole("heading", { name: "No check-in from Margaret today" }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Call Margaret now" })).toHaveAttribute(
    "href",
    `tel:${margaretPhone.stored}`,
  );

  // Tom, a Viewer, can look but not take it on (user decision, Step 21: Admins only).
  await tom.goto(new URL(s15).pathname);
  await expect(tom.getByRole("heading", { name: "No check-in from Margaret today" })).toBeVisible();
  await expect(tom.getByRole("button", { name: /I’m handling this|Mark resolved/ })).toHaveCount(0);
  const checkinId = s15.split("/").at(-1)!;
  const ack = `/api/v1/parents/${parentId}/alerts/${checkinId}/acknowledge`;
  expect(
    await tom.evaluate(async (url) => (await fetch(url, { method: "POST" })).status, ack),
  ).toBe(403);

  // Sarah acknowledges, then resolves with a note.
  await page.getByRole("button", { name: "I’m handling this" }).click();
  await expect(page.getByText(/^You’re handling this — since 11:0\d AM/)).toBeVisible();
  await page.getByText("Reached Margaret by phone").click();
  await page.getByLabel("Note (optional)").fill("She was in the garden.");
  await page.getByRole("button", { name: "Mark resolved" }).click();
  await expect(page.getByText(/^Resolved by .+ at 11:0\d AM/)).toBeVisible();
  await expect(page.getByText("“She was in the garden.”")).toBeVisible();
  await expect
    .poll(() => textsTo(ana.phone.stored).at(-1))
    .toBe(
      `Update: Margaret is okay. ${sarah.email} marked the missed check-in resolved: Reached Margaret by phone. Note: She was in the garden.`,
    );
  await tom.reload();
  await expect(tom.getByText(/^Resolved by .+ at 11:0\d AM/)).toBeVisible();

  // ---- Day 3: missed again, and then Margaret taps late: everyone gets the all-clear ----
  for (const time of ["08:00", "09:00", "11:00"]) {
    await setClock(inNewYork(day(3), time));
    await sweep(page);
  }
  expect(textsTo(ana.phone.stored)).toHaveLength(3);
  await setClock(inNewYork(day(3), "11:30"));
  await phone.goto("/senior/checkin");
  await okButton(phone).click();
  await expect(phone.getByText("Done — have a good day, Margaret.")).toBeVisible();

  await expect
    .poll(() => textsTo(ana.phone.stored).at(-1))
    .toMatch(/^All clear: Margaret checked in late, at 11:3\d AM\. Nothing more to do\.$/);
  await expect
    .poll(() => emailsTo(sarah.email).at(-1)?.subject)
    .toBe("All clear: Margaret checked in");
  expect(emailsTo(ana.email).map((m) => m.subject)).toEqual([
    "No check-in from Margaret today",
    "Margaret is okay",
    "No check-in from Margaret today",
    "All clear: Margaret checked in",
  ]);
  // Tom, a Viewer, was never sent anything (Q2).
  const [tomUser] = await sql<{ email: string }>(
    "select u.email from users u join memberships m on m.user_id = u.id join circles c on c.id = m.circle_id where c.parent_id = $1 and m.role = 'viewer'",
    [parentId],
  );
  expect(emailsTo(tomUser.email).filter((m) => !/sign-in|sign in/i.test(m.subject ?? ""))).toEqual(
    [],
  );
  await page.goto("/dashboard");
  await expect(page.getByText(/^Checked in · 11:3\d AM$/)).toBeVisible();
  await expect(page.getByText("No check-in from Margaret today")).toHaveCount(0);

  await tomContext.close();
  await phoneContext.close();
});
