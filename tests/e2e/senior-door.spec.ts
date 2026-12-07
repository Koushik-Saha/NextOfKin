import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { signIn, sql } from "./family";

// Step 21, flow 4 in the browser: Margaret's senior cookie, copied into another browser, never
// draws a child page. The child pages are read from src/app, so a new one is covered by itself.

test.use({ viewport: { width: 390, height: 844 }, timezoneId: "America/Denver" });

const freshPhone = () => `+1${randomInt(2_000_000_000, 10_000_000_000)}`;
const hashLink = (token: string) =>
  createHash("sha256").update(`senior-link:${token}`).digest("base64url");

/** Every child page's address pattern, from the files under src/app/(child). */
function childPages(dir = path.join(process.cwd(), "src/app/(child)")): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return childPages(full);
    if (entry.name !== "page.tsx") return [];
    return [
      path
        .dirname(full)
        .slice(path.join(process.cwd(), "src/app/(child)").length)
        .split(path.sep)
        .join("/"),
    ];
  });
}

test("a senior cookie replayed in another browser never draws a child page", async ({
  page,
  browser,
}) => {
  // Every child page, each compiled on first visit by the dev server.
  test.setTimeout(240_000);
  // Sarah's family, with things only family should see: a medication, a missed day.
  const sarahId = await signIn(page);
  const secret = `Medicine-${randomUUID()}`;
  const token = randomBytes(32).toString("base64url");
  const [parent] = await sql(
    `insert into parents (full_name, date_of_birth, primary_language, phone, checkin_time, grace_minutes)
     values ('Margaret Ellis', '1948-03-04', 'English', $1, '09:00', 120) returning id`,
    [freshPhone()],
  );
  const [circle] = await sql("insert into circles (parent_id) values ($1) returning id", [
    parent.id,
  ]);
  await sql(
    "insert into memberships (circle_id, user_id, role, status) values ($1, $2, 'admin', 'active')",
    [circle.id, sarahId],
  );
  await sql(
    "insert into memberships (circle_id, role, status, link_token_hash) values ($1, 'senior', 'active', $2)",
    [circle.id, hashLink(token)],
  );
  await sql(
    "insert into medications (parent_id, name, dose, schedule) values ($1, $2, '10 mg', 'Morning')",
    [parent.id, secret],
  );
  const [day] = await sql(
    `insert into checkins (parent_id, local_date, due_at, grace_ends_at, status, escalated_at)
     values ($1, current_date - 1, now() - interval '1 day', now() - interval '22 hours', 'missed',
       now() - interval '22 hours') returning id`,
    [parent.id],
  );
  const [sarah] = await sql("select email from users where id = $1", [sarahId]);

  // Margaret opens her link; her cookie is copied into a fresh browser that has nothing else.
  const phone = await browser.newContext();
  const margaret = await phone.newPage();
  await margaret.goto(`/senior/t/${token}`);
  await expect(margaret).toHaveURL("/senior/checkin");
  const cookies = await phone.cookies();
  expect(cookies.map((c) => c.name)).toEqual(["nextofkin_senior"]);
  const replay = await browser.newContext();
  await replay.addCookies(cookies);
  const other = await replay.newPage();

  const fill: Record<string, string> = { id: parent.id, checkinId: day.id, step: "1" };
  const pages = childPages().map((p) => p.replace(/\[(\w+)\]/g, (_, name: string) => fill[name]));
  expect(pages).toContain("/dashboard");
  expect(pages.length).toBeGreaterThanOrEqual(12);
  for (const address of pages) {
    // The first answer is a redirect to her own page, with nothing of the child page in it.
    // Its own connection: an idle kept-alive one may be closed by the server as it is reused.
    const response = await other.request.get(address, {
      maxRedirects: 0,
      headers: { connection: "close" },
    });
    const body = await response.text();
    expect([response.status(), address]).toEqual([307, address]);
    expect(response.headers().location).toBe("/senior/checkin");
    for (const leak of [secret, sarah.email, "Margaret Ellis"]) {
      expect(body.includes(leak), `${address} shows ${leak}`).toBe(false);
    }
    // And in the browser, she lands on her own page. A new tab each time: her page may move on
    // by itself, and that must not be mistaken for this address failing.
    const tab = await replay.newPage();
    await tab.goto(address);
    await expect(tab).toHaveURL("/senior/checkin");
    await expect(tab.getByText(secret)).toHaveCount(0);
    await tab.close();
  }
  // The child APIs say no, too (asked from her own page, so the cookie goes with it).
  await other.goto("/senior/who-can-see");
  expect(
    await other.evaluate(
      async (id) => (await fetch(`/api/v1/parents/${id}/medications`)).status,
      parent.id,
    ),
  ).toBe(403);

  await phone.close();
  await replay.close();
});

test("an Admin's new link kills the old one: S16 with the Admin's number, the replay ends too", async ({
  page,
  browser,
}) => {
  const sarahId = await signIn(page);
  const sarahPhone = freshPhone();
  await sql("update users set display_name = 'Sarah', phone = $2 where id = $1", [
    sarahId,
    sarahPhone,
  ]);
  const token = randomBytes(32).toString("base64url");
  const [parent] = await sql(
    "insert into parents (full_name, date_of_birth, primary_language) values ('Margaret Ellis', '1948-03-04', 'English') returning id",
  );
  const [circle] = await sql("insert into circles (parent_id) values ($1) returning id", [
    parent.id,
  ]);
  await sql(
    "insert into memberships (circle_id, user_id, role, status) values ($1, $2, 'admin', 'active')",
    [circle.id, sarahId],
  );
  await sql(
    "insert into memberships (circle_id, role, status, link_token_hash) values ($1, 'senior', 'active', $2)",
    [circle.id, hashLink(token)],
  );
  const phone = await browser.newContext();
  const margaret = await phone.newPage();
  await margaret.goto(`/senior/t/${token}`);
  await expect(margaret).toHaveURL("/senior/checkin");

  // Sarah makes a new link, the way the app's button does.
  expect(
    await page.evaluate(
      async (id) =>
        (await fetch(`/api/v1/parents/${id}/senior-link/regenerate`, { method: "POST" })).status,
      parent.id,
    ),
  ).toBe(201);

  // The session that link opened is over: back to the calm start page, no error. (A new tab: the
  // open page may already be moving there by itself.)
  const again = await phone.newPage();
  await again.goto("/senior/checkin");
  await expect(again).toHaveURL("/senior/start");
  await again.close();
  await margaret.close();
  // The old link: S16, who to call, never blame.
  await phone.clearCookies();
  const fresh = await phone.newPage();
  await fresh.goto(`/senior/t/${token}`);
  await expect(
    fresh.getByRole("heading", { name: "This link isn’t active anymore" }),
  ).toBeVisible();
  await expect(fresh.getByRole("link", { name: "Call Sarah" })).toHaveAttribute(
    "href",
    `tel:${sarahPhone}`,
  );
  expect(await fresh.locator("main").innerText()).not.toMatch(
    /error|invalid|wrong|expired|denied|password/i,
  );
  await phone.close();
});
