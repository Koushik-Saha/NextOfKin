import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";
import { DB_FILE, SMS_OUTBOX } from "./env";
import { signIn } from "./family";

test.use({ viewport: { width: 390, height: 844 }, timezoneId: "America/Denver" });

const freshPhone = () => `+1${randomInt(2_000_000_000, 10_000_000_000)}`;
const hashLink = (token: string) =>
  createHash("sha256").update(`senior-link:${token}`).digest("base64url");
const newToken = () => randomBytes(32).toString("base64url");

async function sql<T = Record<string, string>>(text: string, values: unknown[] = []): Promise<T[]> {
  const client = new Client({ connectionString: readFileSync(DB_FILE, "utf8") });
  await client.connect();
  return client
    .query(text, values)
    .then((result) => result.rows as T[])
    .finally(() => client.end());
}

async function family() {
  const [token, phone, adminPhone] = [newToken(), freshPhone(), freshPhone()];
  const [parent] = await sql(
    "insert into parents (full_name, date_of_birth, primary_language, phone) values ('Margaret Ellis', '1948-03-04', 'English', $1) returning id",
    [phone],
  );
  const [circle] = await sql("insert into circles (parent_id) values ($1) returning id", [
    parent.id,
  ]);
  const [user] = await sql(
    "insert into users (email, display_name, phone) values ($1, 'Sarah', $2) returning id",
    [`${randomUUID()}@example.com`, adminPhone],
  );
  await sql(
    "insert into memberships (circle_id, user_id, role, status) values ($1, $2, 'admin', 'active')",
    [circle.id, user.id],
  );
  const [senior] = await sql(
    "insert into memberships (circle_id, role, status, link_token_hash) values ($1, 'senior', 'active', $2) returning id",
    [circle.id, hashLink(token)],
  );
  return { token, phone, adminPhone, parentId: parent.id, seniorId: senior.id };
}

/** What replaceSeniorLink does, until Step 10 gives an Admin the button for it. */
async function replaceLink(home: Awaited<ReturnType<typeof family>>) {
  await sql("insert into retired_senior_links (membership_id, token_hash) values ($1, $2)", [
    home.seniorId,
    hashLink(home.token),
  ]);
  await sql("update memberships set link_token_hash = $2 where id = $1", [
    home.seniorId,
    hashLink(newToken()),
  ]);
}

const codesFor = (phone: string) =>
  (existsSync(SMS_OUTBOX) ? readdirSync(SMS_OUTBOX).sort() : [])
    .map(
      (file) =>
        JSON.parse(readFileSync(path.join(SMS_OUTBOX, file), "utf8")) as {
          to: string;
          body: string;
        },
    )
    .filter((sms) => sms.to === phone)
    .map((sms) => /\d{6}/.exec(sms.body)![0]);

/** Waits for the answer itself, so a slow computer is never mistaken for a broken page. */
const reportAnswered = (page: Page, status: number) =>
  page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/v1/senior/timezone") && response.status() === status,
  );

/** The senior rules that hold on every senior page, whatever state it is in. */
async function expectSeniorRules(page: Page) {
  const text = await page.locator("main").innerText();
  expect(text).not.toMatch(/dashboard|sync|token|profile|settings/i);
  expect(text).not.toMatch(
    /error|invalid|wrong|fail|incorrect|expired|denied|sign in|log in|password|email/i,
  );
  await expect(page.locator("input[type=password], input[type=email]")).toHaveCount(0);
  const problems = await page.locator("main *").evaluateAll((all) =>
    all.flatMap((e) => {
      const own = [...e.childNodes].some(
        (n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim(),
      );
      const size = parseFloat(getComputedStyle(e).fontSize);
      const found = [];
      if (own && size < 20) found.push(`${e.textContent}: ${size}px type`);
      if (e.matches("p:not([id$=-hint])") && own && size < 24)
        found.push(`${e.textContent}: ${size}px body`);
      if (e.matches("button, a, input") && e.getBoundingClientRect().height < 56)
        found.push(`${e.textContent}: short`);
      return found;
    }),
  );
  expect(problems).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
}

test("the personal link opens the senior’s page, and nothing else", async ({ page }) => {
  const home = await family();
  await page.goto(`/senior/t/${home.token}`);
  await expect(page).toHaveURL("/senior/checkin");
  await expect(
    page.getByRole("heading", { name: /^(Hello|Good (morning|afternoon|evening)), Margaret$/ }),
  ).toBeVisible();
  await expectSeniorRules(page);

  const cookies = await page.context().cookies();
  expect(cookies.map(({ name }) => name)).toEqual(["nextofkin_senior"]);
  expect(cookies[0]).toMatchObject({ httpOnly: true, secure: true, sameSite: "Lax" });

  await page.goto("/senior/who-can-see");
  await expect(page).toHaveURL("/senior/who-can-see");
  await expectSeniorRules(page);

  for (const child of [
    "/dashboard",
    "/login",
    "/login?next=%2Fdashboard",
    "/login?error=expired",
  ]) {
    await page.goto(child);
    await expect(page).toHaveURL("/senior/checkin");
  }
  expect(await page.evaluate(async () => (await fetch("/api/v1/me")).status)).toBe(403);
});

test("replacing the link kills it, and the open page, at once", async ({ page }) => {
  const home = await family();
  await page.goto(`/senior/t/${home.token}`);
  await expect(page).toHaveURL("/senior/checkin");
  await replaceLink(home);
  await page.goto("/senior/checkin");
  await expect(page).toHaveURL("/senior/start");
  await expectSeniorRules(page);

  await page.context().clearCookies();
  const response = await page.goto(`/senior/t/${home.token}`);
  expect(response!.status()).toBe(200);
  await expect(page.getByRole("heading", { name: "This link isn’t active anymore" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Call Sarah" })).toHaveAttribute(
    "href",
    `tel:${home.adminPhone}`,
  );
  await expectSeniorRules(page);
  expect(await page.context().cookies()).toEqual([]);
});

test("a made-up link is calm, is not a 404, and shows nobody’s number", async ({ page }) => {
  const response = await page.goto(`/senior/t/${newToken()}`);
  expect(response!.status()).toBe(200);
  await expect(page.getByRole("heading", { name: "This link isn’t active anymore" })).toBeVisible();
  await expect(page.getByRole("link")).toHaveCount(0);
  await expectSeniorRules(page);
});

test("the link’s address is not passed on to other sites", async ({ page }) => {
  await page.goto(`/senior/t/${newToken()}`);
  await expect(page.locator("meta[name=referrer]")).toHaveAttribute("content", "no-referrer");
});

test("a text code opens who-can-see, and never check-in", async ({ page }) => {
  const home = await family();
  await page.goto("/senior/who-can-see");
  await expect(page).toHaveURL("/senior/code");
  await expectSeniorRules(page);

  await page.getByLabel("Phone number").fill("555");
  await page.getByRole("button", { name: "Text me a code" }).click();
  await expect(page.getByText("We need the whole phone number, with the area code.")).toBeVisible();
  await expect(page.getByLabel("Phone number")).toHaveValue("555");
  await expectSeniorRules(page);

  await page.getByLabel("Phone number").fill(home.phone.slice(2));
  await page.getByRole("button", { name: "Text me a code" }).click();
  await expect(page.getByLabel("Enter the code")).toBeVisible();
  await expectSeniorRules(page);
  await expect.poll(() => codesFor(home.phone).length).toBe(1);
  const code = codesFor(home.phone)[0];

  await page.getByLabel("Enter the code").fill(code === "000000" ? "000001" : "000000");
  await page.getByRole("button", { name: "Enter code" }).click();
  await expect(page.getByText("That code didn’t work. We can text you a new one.")).toBeVisible();
  await expectSeniorRules(page);

  await page.getByLabel("Enter the code").fill(code);
  await page.getByRole("button", { name: "Enter code" }).click();
  await expect(page).toHaveURL("/senior/who-can-see");
  for (const elsewhere of ["/senior/checkin", "/dashboard", "/login", "/senior/code"]) {
    await page.goto(elsewhere);
    await expect(page).toHaveURL("/senior/who-can-see");
  }
  expect(await page.evaluate(async () => (await fetch("/api/v1/me")).status)).toBe(403);
});

test("a shared phone asks who is there, but only after the right code", async ({ page }) => {
  const [one, two] = [await family(), await family()];
  await sql("update parents set phone = $1, full_name = 'Robert Ellis' where id = $2", [
    one.phone,
    two.parentId,
  ]);
  await page.goto("/senior/code");
  await page.getByLabel("Phone number").fill(one.phone);
  await page.getByRole("button", { name: "Text me a code" }).click();
  await expect.poll(() => codesFor(one.phone).length).toBe(1);
  const code = codesFor(one.phone)[0];
  await page.getByLabel("Enter the code").fill(code === "000000" ? "000001" : "000000");
  await page.getByRole("button", { name: "Enter code" }).click();
  await expect(page.getByText("That code didn’t work.")).toBeVisible();
  await expect(page.getByText("Robert Ellis")).toHaveCount(0);

  await page.getByLabel("Enter the code").fill(code);
  await page.getByRole("button", { name: "Enter code" }).click();
  await expect(page.getByRole("heading", { name: "Who are you?" })).toBeVisible();
  // Inside main: in development Next.js adds a tools button of its own to every page.
  await expect(page.locator("main").getByRole("button")).toHaveText([
    "Margaret Ellis",
    "Robert Ellis",
  ]);
  await expectSeniorRules(page);
  await page.getByRole("button", { name: "Robert Ellis" }).click();
  await expect(page).toHaveURL("/senior/who-can-see");
  // Only this couple's sessions: other tests run at the same time on the same database.
  const sessions = await sql("select membership_id from sessions where membership_id in ($1, $2)", [
    one.seniorId,
    two.seniorId,
  ]);
  expect(sessions).toEqual([{ membership_id: two.seniorId }]);
});

test("an unknown number sees the same screens, is sent nothing, and after five tries rests", async ({
  page,
}) => {
  const phone = freshPhone();
  await page.goto("/senior/code");
  await page.getByLabel("Phone number").fill(phone);
  await page.getByRole("button", { name: "Text me a code" }).click();
  for (let i = 0; i < 5; i++) {
    await page.getByLabel("Enter the code").fill("000000");
    const answer = page.waitForResponse("**/otp/verify");
    await page.getByRole("button", { name: "Enter code" }).click();
    expect((await answer).status()).toBe(i < 4 ? 401 : 429);
  }
  await expect(page.getByText("Let’s take a short break.")).toBeVisible();
  await expectSeniorRules(page);
  expect(codesFor(phone)).toEqual([]);
});

test("no connection: stays calm and keeps what was typed", async ({ page, context }) => {
  await page.goto("/senior/code");
  await page.getByLabel("Phone number").fill("(213) 555-0147");
  await context.setOffline(true);
  await page.getByRole("button", { name: "Text me a code" }).click();
  await expect(page.getByText("We couldn’t reach NextOfKin just now.")).toBeVisible();
  await expect(page.getByLabel("Phone number")).toHaveValue("(213) 555-0147");
  await expectSeniorRules(page);
});

test("the device’s time zone is saved once a day, and again when the device moves", async ({
  page,
  browser,
}) => {
  const home = await family();
  const zone = async () =>
    (await sql("select senior_timezone from parents where id = $1", [home.parentId]))[0]
      .senior_timezone;
  let reports = 0;
  page.on("request", (request) => (reports += Number(request.url().endsWith("/senior/timezone"))));
  const saved = reportAnswered(page, 204);
  await page.goto(`/senior/t/${home.token}`);
  await saved;
  expect(await zone()).toBe("America/Denver");
  // The page notes today's report only after the answer arrives.
  await page.waitForFunction(() =>
    Object.keys(localStorage).some((key) => key.startsWith("nextofkin:timezone:")),
  );
  const first = reports;
  await page.goto("/senior/who-can-see");
  await page.goto("/senior/checkin");
  await page.waitForTimeout(800);
  expect(reports).toBe(first);

  const moved = await browser.newContext({
    timezoneId: "America/New_York",
    storageState: await page.context().storageState(),
  });
  const there = await moved.newPage();
  const savedThere = reportAnswered(there, 204);
  await there.goto(new URL("/senior/checkin", page.url()).toString());
  await savedThere;
  expect(await zone()).toBe("America/New_York");
  await moved.close();
});

test("a failed time zone report is invisible and tried again next time", async ({ page }) => {
  const home = await family();
  const zone = async () =>
    (await sql("select senior_timezone from parents where id = $1", [home.parentId]))[0]
      .senior_timezone;
  await page.route("**/api/v1/senior/timezone", (route) => route.fulfill({ status: 500 }));
  const failed = reportAnswered(page, 500);
  await page.goto(`/senior/t/${home.token}`);
  await failed;
  await expectSeniorRules(page);
  expect(await zone()).toBeNull();
  await page.unroute("**/api/v1/senior/timezone");
  const saved = reportAnswered(page, 204);
  await page.goto("/senior/checkin");
  await saved;
  expect(await zone()).toBe("America/Denver");
});

// ---- Step 12: S16, the check-in page ----

const GREETING = /^(Good (morning|afternoon|evening)), Margaret$/;

/** Margaret with a daily check-in, and Sarah signed in on her own phone to watch the dashboard. */
async function checkinFamily(page: Page) {
  const adminId = await signIn(page);
  const [token, phone] = [newToken(), freshPhone()];
  const [parent] = await sql(
    `insert into parents (full_name, date_of_birth, primary_language, phone, checkin_time,
       grace_minutes, senior_timezone)
     values ('Margaret Ellis', '1948-03-04', 'English', $1, '09:00', 120, 'America/Denver')
     returning id`,
    [phone],
  );
  const [circle] = await sql("insert into circles (parent_id) values ($1) returning id", [
    parent.id,
  ]);
  await sql(
    "insert into memberships (circle_id, user_id, role, status) values ($1, $2, 'admin', 'active')",
    [circle.id, adminId],
  );
  await sql(
    "insert into memberships (circle_id, role, status, link_token_hash) values ($1, 'senior', 'active', $2)",
    [circle.id, hashLink(token)],
  );
  return { token, parentId: parent.id as string };
}

const okButton = (page: Page) => page.getByRole("button", { name: "I’M OK" });

/** Exactly one primary action: I'M OK, or nothing once it is done; and only the one way out. */
async function expectOneAction(page: Page, primary: boolean) {
  await expect(okButton(page)).toHaveCount(primary ? 1 : 0);
  await expect(page.locator("main").getByRole("button")).toHaveCount(primary ? 1 : 0);
  await expect(page.locator("main").getByRole("link")).toHaveText(["Who can see my info?"]);
}

test("the personal link, I'M OK, and the dashboard says checked in", async ({ page, browser }) => {
  const home = await checkinFamily(page);
  await page.goto("/dashboard");
  await expect(page.getByText(/^Not yet · due 9:00 AM$/)).toBeVisible();

  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const phone = await context.newPage();
  await phone.goto(`/senior/t/${home.token}`);
  await expect(phone).toHaveURL("/senior/checkin");
  await expect(phone.getByRole("heading", { name: GREETING })).toBeVisible();
  await expectSeniorRules(phone);
  await expectOneAction(phone, true);

  // The Design's I'M OK: 132px tall, a 40px label, in the bottom half of the screen.
  const box = (await okButton(phone).boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(132);
  expect(box.y).toBeGreaterThan(844 / 2);
  expect(
    await okButton(phone)
      .getByText("I’M OK")
      .evaluate((label) => getComputedStyle(label).fontSize),
  ).toBe("40px");

  await okButton(phone).click();
  await expect(phone.getByText("Done — have a good day, Margaret.")).toBeVisible();
  await expect(phone.getByText("Your family can see you’re okay.")).toBeVisible();
  await expect(phone.getByText(/^You checked in at \d{1,2}:\d{2} (AM|PM)\.$/)).toBeVisible();
  await expectOneAction(phone, false);
  await expectSeniorRules(phone);

  // Opening it again shows Confirmed, never the button.
  await phone.reload();
  await expect(phone.getByText("Done — have a good day, Margaret.")).toBeVisible();
  await expectOneAction(phone, false);

  await page.reload();
  await expect(page.getByText(/^Checked in · \d{1,2}:\d{2} (AM|PM)$/)).toBeVisible();
  const [row] = await sql("select status, method from checkins where parent_id = $1", [
    home.parentId,
  ]);
  expect(row).toEqual({ status: "ok", method: "link" });
  await context.close();
});

test("offline, the tap is kept and sent once it can be; Done only after the server has it", async ({
  page,
  browser,
}) => {
  const home = await checkinFamily(page);
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const phone = await context.newPage();
  await phone.goto(`/senior/t/${home.token}`);
  await expect(okButton(phone)).toBeVisible();
  const before = (await okButton(phone).boundingBox())!;

  await context.setOffline(true);
  await okButton(phone).click();
  await expect(
    phone.getByText("We’ll keep trying — or reply OK to our text message."),
  ).toBeVisible();
  await expect(phone.getByText("Done — have a good day, Margaret.")).toHaveCount(0);
  // The button stays exactly where it was.
  expect(await okButton(phone).boundingBox()).toEqual(before);
  await expectSeniorRules(phone);
  expect(await sql("select * from checkins where parent_id = $1", [home.parentId])).toEqual([]);

  await context.setOffline(false);
  await expect(phone.getByText("Done — have a good day, Margaret.")).toBeVisible();
  const [row] = await sql("select status from checkins where parent_id = $1", [home.parentId]);
  expect(row.status).toBe("ok");
  await context.close();
});

test("the link in the morning text opens check-in for that day, and then is done", async ({
  page,
  browser,
}) => {
  const home = await checkinFamily(page);
  const day = newToken();
  const dayHash = createHash("sha256").update(`senior-day:${day}`).digest("base64url");
  const [checkin] = await sql(
    `insert into checkins (parent_id, local_date, due_at, grace_ends_at, time_zone, prompt_sent_at,
       prompt_token_hash, prompt_link_expires_at)
     values ($1, (now() at time zone 'America/Denver')::date, now(), now() + interval '2 hours',
       'America/Denver', now(), $2, now() + interval '1 hour') returning id`,
    [home.parentId, dayHash],
  );
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const phone = await context.newPage();
  await phone.goto(`/senior/d/${day}`);
  await expect(phone).toHaveURL("/senior/checkin");
  await expectOneAction(phone, true);
  await okButton(phone).click();
  await expect(phone.getByText("Done — have a good day, Margaret.")).toBeVisible();

  // Once the day is over, the link says so calmly.
  await sql(
    "update checkins set prompt_link_expires_at = now() - interval '1 minute' where id = $1",
    [checkin.id],
  );
  await phone.context().clearCookies();
  await phone.goto(`/senior/d/${day}`);
  await expect(phone.getByRole("heading", { name: "This link was for another day" })).toBeVisible();
  await expectSeniorRules(phone);
  await context.close();
});

test("a tap made offline is kept on the phone, and sent when the page opens again", async ({
  page,
  browser,
}) => {
  const home = await checkinFamily(page);
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const phone = await context.newPage();
  await phone.goto(`/senior/t/${home.token}`);
  await expect(okButton(phone)).toBeVisible();
  await context.setOffline(true);
  await okButton(phone).click();
  await expect(
    phone.getByText("We’ll keep trying — or reply OK to our text message."),
  ).toBeVisible();
  // The page is closed before the connection comes back.
  await phone.goto("about:blank");
  await context.setOffline(false);
  expect(await sql("select * from checkins where parent_id = $1", [home.parentId])).toEqual([]);

  await phone.goto("/senior/checkin");
  await expect(phone.getByText("Done — have a good day, Margaret.")).toBeVisible();
  const [row] = await sql("select status from checkins where parent_id = $1", [home.parentId]);
  expect(row.status).toBe("ok");
  await context.close();
});

// ---- Step 14: S17, who can see, and asking to remove someone (decision Q3) ----

test("ask to remove someone: the family is told, an Admin removes them, the page says so", async ({
  page,
  browser,
}) => {
  const home = await checkinFamily(page);
  const [circle] = await sql("select id from circles where parent_id = $1", [home.parentId]);
  await sql(
    "update users set display_name = 'Sarah' where id = (select user_id from memberships where circle_id = $1 and role = 'admin')",
    [circle.id],
  );
  const tomContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const tom = await tomContext.newPage();
  const tomId = await signIn(tom);
  await sql("update users set display_name = 'Tom' where id = $1", [tomId]);
  await sql(
    "insert into memberships (circle_id, user_id, role, status, relationship) values ($1, $2, 'admin', 'active', 'son')",
    [circle.id, tomId],
  );

  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const phone = await context.newPage();
  await phone.goto(`/senior/t/${home.token}`);
  await phone.getByRole("link", { name: "Who can see my info?" }).click();
  await expect(phone).toHaveURL("/senior/who-can-see");
  await expect(phone.getByText("Tom, your son — can see and change things")).toBeVisible();
  await expect(phone.getByText("Sarah — can see and change things")).toBeVisible();
  await expectSeniorRules(phone);
  expect(await phone.locator("main").innerText()).not.toMatch(/admin|viewer|revoke/i);

  // Nothing is sent until Margaret says so in the dialog: Cancel leaves no request behind.
  const dialog = phone.getByRole("dialog");
  // Keep tapping until the page is ready to listen: a busy dev server can still be loading its
  // script, and a tap before then does nothing (the dialog never opens).
  await expect(async () => {
    if (!(await dialog.isVisible())) {
      await phone.getByRole("button", { name: "Ask to remove Tom" }).click();
    }
    await expect(dialog).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 30_000 });
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  await phone.waitForTimeout(1000);
  expect(await sql("select * from removal_requests where parent_id = $1", [home.parentId])).toEqual(
    [],
  );

  await phone.getByRole("button", { name: "Ask to remove Tom" }).click();
  await expect(dialog).toContainText(
    "Ask your family to remove Tom? Tom keeps access until your family removes them. Your family will be told you asked.",
  );
  await dialog.getByRole("button", { name: "Send request" }).click();
  await expect(phone.getByText("We told your family you want Tom removed.")).toBeVisible();
  await expect(
    phone.getByText(/^You asked on [A-Z][a-z]{2} \d{1,2} — waiting for your family\.$/),
  ).toBeVisible();
  await expect(phone.getByRole("button", { name: "Ask to remove Tom" })).toHaveCount(0);
  await expectSeniorRules(phone);

  // Sarah answers it from the family circle.
  await page.goto(`/dashboard/parents/${home.parentId}/family`);
  const request = page
    .getByRole("status")
    .filter({ hasText: "Margaret asked to remove Tom from the circle." });
  await request.getByRole("button", { name: "Remove Tom" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Remove Tom" }).click();
  await expect(request).toHaveCount(0);

  await phone.reload();
  await expect(phone.getByText("Tom was removed, as you asked.")).toBeVisible();
  await expect(phone.getByText(/^Tom, your son/)).toHaveCount(0);
  // Sarah is now the only one who looks after the card, so she can't be asked about.
  await expect(
    phone.getByText("This person manages your card — ask them if you want changes."),
  ).toBeVisible();
  await expect(phone.getByRole("button", { name: /^Ask to remove/ })).toHaveCount(0);
  await expectSeniorRules(phone);

  // Tom's open session no longer reaches Margaret's card.
  await tom.goto(`/dashboard/parents/${home.parentId}/card`);
  await expect(tom.getByText(/could not be found|404/i).first()).toBeVisible();
  await context.close();
  await tomContext.close();
});

test("offline, the list stays and asking waits, with the reason in words", async ({
  page,
  browser,
}) => {
  const home = await checkinFamily(page);
  const [circle] = await sql("select id from circles where parent_id = $1", [home.parentId]);
  const otherContext = await browser.newContext();
  const other = await otherContext.newPage();
  const otherId = await signIn(other);
  await sql("update users set display_name = 'Dan' where id = $1", [otherId]);
  await sql(
    "insert into memberships (circle_id, user_id, role, status, relationship) values ($1, $2, 'viewer', 'active', 'nephew')",
    [circle.id, otherId],
  );
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const phone = await context.newPage();
  await phone.goto(`/senior/t/${home.token}`);
  await phone.goto("/senior/who-can-see");
  await expect(
    phone.getByText("Dan, your nephew — can look, but can’t change anything"),
  ).toBeVisible();
  await context.setOffline(true);
  await expect(
    phone.getByText(
      /^You’re offline\. Last updated \d{1,2}:\d{2} (AM|PM)\. Asking to remove someone has to wait until you’re connected again\.$/,
    ),
  ).toBeVisible();
  await expect(phone.getByRole("button", { name: "Ask to remove Dan" })).toBeDisabled();
  await expectSeniorRules(phone);
  await context.setOffline(false);
  await expect(phone.getByRole("button", { name: "Ask to remove Dan" })).toBeEnabled();
  expect(await sql("select * from removal_requests where parent_id = $1", [home.parentId])).toEqual(
    [],
  );
  await context.close();
  await otherContext.close();
});

/**
 * Step 24: everything a senior can read on the page, including what is only heard (labels) or seen
 * in the tab (the title), is free of the banned words. At 200% text, nothing runs off the side,
 * no text is cut off, and the main button is still there to tap.
 */
async function expectSeniorAt200(page: Page) {
  await page.evaluate(() => (document.documentElement.style.fontSize = "200%"));
  await expect(page.locator("html")).toHaveCSS("font-size", "32px");
  const everything = await page.evaluate(() =>
    [
      document.title,
      document.body.innerText,
      ...[...document.querySelectorAll("[aria-label],[title],[alt],[placeholder]")].flatMap((e) =>
        ["aria-label", "title", "alt", "placeholder"].map((name) => e.getAttribute(name) ?? ""),
      ),
    ].join("\n"),
  );
  expect(everything).not.toMatch(/dashboard|sync|token|profile|settings/i);
  expect(everything).not.toMatch(/error|invalid|wrong|fail|incorrect|expired|denied/i);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const clipped = await page.locator("main *").evaluateAll((all) =>
    all
      .filter((e) => {
        const own = [...e.childNodes].some(
          (n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim(),
        );
        return own && (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1);
      })
      .filter((e) => getComputedStyle(e).overflow !== "visible")
      .map((e) => e.textContent),
  );
  expect(clipped).toEqual([]);
}

test("Step 24: S16, S17 and the dead link at 200% text, with no banned word anywhere", async ({
  page,
  browser,
}) => {
  const home = await checkinFamily(page);
  page = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  await page.goto(`/senior/t/${home.token}`);
  await expect(page).toHaveURL("/senior/checkin");
  await expectSeniorAt200(page);
  // The one thing she came for is still there, whole, and big enough.
  await okButton(page).scrollIntoViewIfNeeded();
  await expect(okButton(page)).toBeInViewport({ ratio: 1 });
  const box = (await okButton(page).boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(120);
  expect(box.x + box.width).toBeLessThanOrEqual(390);

  await page.goto("/senior/who-can-see");
  await expect(page).toHaveURL("/senior/who-can-see");
  await expectSeniorAt200(page);
  expect(await page.locator("main").innerText()).not.toMatch(/admin|viewer|revoke/i);

  await page.context().clearCookies();
  await page.goto(`/senior/t/${randomBytes(32).toString("base64url")}`);
  await expect(page.getByRole("heading", { name: "This link isn’t active anymore" })).toBeVisible();
  await expectSeniorAt200(page);
});
