import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { DEMO, runSeed } from "../../src/db/demo-seed";
import { DB_FILE, OUTBOX, PORT } from "./env";

// Step 22's acceptance: after seeding, the printed senior link, the share link and Sarah's sign-in
// work, and the screens show the demo family in each state.

test.use({ viewport: { width: 390, height: 844 }, timezoneId: DEMO.zone });

async function signInAs(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("button", { name: "Email me a sign-in link" }).click();
  await expect(page.getByText("Check your inbox")).toBeVisible();
  const mail = readdirSync(OUTBOX)
    .sort()
    .map(
      (file) => JSON.parse(readFileSync(path.join(OUTBOX, file), "utf8")) as Record<string, string>,
    )
    .filter((m) => m.to === email)
    .at(-1)!;
  await page.goto(/http\S+/.exec(mail.text)![0]);
  await expect(page).toHaveURL("/dashboard");
}

test("the demo seed: Sarah signs in, the card, the share link, Margaret's link, the missed day", async ({
  page,
  browser,
}) => {
  const printed: string[] = [];
  const seeded = await runSeed(
    {
      SEED_DEMO: "true",
      DATABASE_URL: readFileSync(DB_FILE, "utf8"),
      APP_URL: `http://localhost:${PORT}`,
    },
    (text) => printed.push(text),
  );
  expect(printed.join("\n")).toContain(seeded.seniorUrl);

  // Sarah signs in by the email link, and sees Margaret.
  await page.context().setExtraHTTPHeaders({ "X-Forwarded-For": "10.22.22.22" });
  await signInAs(page, seeded.sarahEmail);
  await expect(page.getByRole("heading", { name: "Margaret Ellis" })).toBeVisible();
  await expect(page.getByText(/due 9:00 AM/)).toBeVisible();

  // The card, with the sample data.
  await page.goto(`/dashboard/parents/${seeded.parentId}/card`);
  for (const fact of [
    "Penicillin",
    "Anaphylaxis",
    "Hypertension",
    "Lisinopril",
    "Warfarin",
    "Metformin",
    "Dr. Anita Patel",
    "Medicare",
    "CVS Pharmacy",
    "Good Samaritan Hospital",
    "Ana Torres",
  ]) {
    await expect(page.getByText(fact).first(), fact).toBeVisible();
  }

  // The missed day before yesterday: S15, resolved, with who was told.
  await page.goto(`/dashboard/parents/${seeded.parentId}/alerts/${DEMO.missedCheckinId}`);
  await expect(page.getByText(/^Resolved by Sarah at /)).toBeVisible();
  await expect(page.getByText("“Reached her by phone”")).toBeVisible();
  await expect(page.getByRole("region", { name: "Who else was told" })).toContainText("Ana Torres");

  // The share link, signed out.
  const stranger = await browser.newContext({ timezoneId: DEMO.zone });
  const hospital = await stranger.newPage();
  const shared = await hospital.goto(new URL(seeded.shareUrl).pathname);
  expect(shared!.status()).toBe(200);
  await expect(hospital.getByText("Penicillin").first()).toBeVisible();
  await stranger.close();

  // Margaret's link opens her I'M OK page.
  const phoneContext = await browser.newContext({ timezoneId: DEMO.zone });
  const phone = await phoneContext.newPage();
  await phone.goto(new URL(seeded.seniorUrl).pathname);
  await expect(phone).toHaveURL("/senior/checkin");
  await expect(phone.getByRole("button", { name: "I’M OK" })).toBeVisible();
  await phoneContext.close();
});
