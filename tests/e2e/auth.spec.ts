import { randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { OUTBOX } from "./env";

test.use({ viewport: { width: 390, height: 844 } });

const freshEmail = () => `${randomUUID()}@example.com`;

function linksFor(email: string): string[] {
  if (!existsSync(OUTBOX)) return [];
  return readdirSync(OUTBOX)
    .sort()
    .map(
      (file) =>
        JSON.parse(readFileSync(path.join(OUTBOX, file), "utf8")) as { to: string; text: string },
    )
    .filter((mail) => mail.to === email)
    .map((mail) => /http\S+/.exec(mail.text)![0]);
}

async function askForLink(page: Page, email: string) {
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("button", { name: "Email me a sign-in link" }).click();
  await expect(
    page.getByText(`Check your inbox — we sent a sign-in link to ${email}.`),
  ).toBeVisible();
  return linksFor(email).at(-1)!;
}

test("sign up, get in, sign out, and find the link used up", async ({ page }) => {
  const email = freshEmail();
  await page.goto("/login");
  const link = await askForLink(page, email);

  await page.goto(link);
  await expect(page).toHaveURL("/dashboard");
  await expect(page.getByRole("link", { name: "Add your parent" })).toBeVisible();
  const me = await (await page.request.get("/api/v1/me")).json();
  expect(me).toEqual({ id: expect.any(String), email, displayName: null });

  const cookie = (await page.context().cookies()).find(({ name }) => name === "nextofkin_session")!;
  expect(cookie).toMatchObject({ httpOnly: true, secure: true, sameSite: "Lax", path: "/" });
  expect(await page.evaluate(() => document.cookie)).not.toContain("nextofkin_session");

  await page.goto("/login");
  await expect(page).toHaveURL("/dashboard");

  // As the page itself would call it: a Secure cookie is only sent from the browser on localhost.
  expect(
    await page.evaluate(
      async () => (await fetch("/api/v1/auth/logout", { method: "POST" })).status,
    ),
  ).toBe(204);
  expect(await page.evaluate(async () => (await fetch("/api/v1/me")).status)).toBe(401);

  await page.goto(link);
  await expect(page).toHaveURL("/login?error=expired");
  await expect(page.getByText("This link has expired or was already used.")).toBeVisible();

  // The address is remembered on this device, so a new link is one tap away.
  await expect(page.getByText(`We’ll send it to ${email}.`)).toBeVisible();
  await page.getByRole("button", { name: "Email me a new link" }).click();
  await expect(page.getByText("Check your inbox")).toBeVisible();
});

test("a page that needs sign-in is where you land afterwards", async ({ page }) => {
  await page.goto("/dashboard");
  await expect(page).toHaveURL("/login?next=%2Fdashboard");
  await page.goto("/login?next=%2Fdashboard%3Ftab%3Dmeds");
  await page.goto(await askForLink(page, freshEmail()));
  await expect(page).toHaveURL("/dashboard?tab=meds");
});

test("a next that leaves the site is ignored", async ({ page }) => {
  await page.goto("/login?next=https%3A%2F%2Fexample.com");
  await page.goto(await askForLink(page, freshEmail()));
  await expect(page).toHaveURL("/dashboard");
});

test("an expired link on a new device asks for the email again", async ({ page }) => {
  await page.goto("/login?error=expired");
  await expect(page.getByText("This link has expired or was already used.")).toBeVisible();
  await expect(page.getByLabel("Email address")).toBeVisible();
});

test("mistakes are explained next to the field, and nothing is sent", async ({ page }) => {
  let requests = 0;
  page.on("request", (request) => (requests += Number(request.url().includes("/magic-link"))));
  await page.goto("/login");
  const submit = page.getByRole("button", { name: "Email me a sign-in link" });
  await submit.click();
  await expect(page.getByText("Enter your email address.")).toBeVisible();
  await page.getByLabel("Email address").fill("sarah@");
  await submit.click();
  await expect(page.getByText("Enter a full email address, like sarah@example.com.")).toBeVisible();
  await expect(page.getByLabel("Email address")).toHaveValue("sarah@");
  expect(requests).toBe(0);
});

test("resend waits 60 seconds, then sends again", async ({ page }) => {
  await page.clock.install();
  const email = freshEmail();
  await page.goto("/login");
  await askForLink(page, email);
  const resend = page.getByRole("button", { name: /^Resend link/ });
  await expect(resend).toBeDisabled();
  await expect(resend).toHaveText(/Resend link in \d+s/);
  await page.clock.runFor(59_000);
  await expect(resend).toBeDisabled();
  await page.clock.runFor(2_000);
  await expect(resend).toBeEnabled();
  await expect(resend).toHaveText("Resend link");
  const answer = page.waitForResponse("**/api/v1/auth/magic-link");
  await resend.click();
  expect((await answer).status()).toBe(202);
  await expect(resend).toBeDisabled();
  await page.getByRole("button", { name: "Wrong inbox? Use a different email" }).click();
  await expect(page.getByLabel("Email address")).toBeVisible();
});

test("offline: says so, keeps the address, and never sends later by itself", async ({
  page,
  context,
}) => {
  const email = freshEmail();
  await page.goto("/login");
  await page.getByLabel("Email address").fill(email);
  await context.setOffline(true);
  await page.getByRole("button", { name: "Email me a sign-in link" }).click();
  await expect(page.getByText("You’re offline, so we didn’t send a link.")).toBeVisible();
  await expect(page.getByLabel("Email address")).toHaveValue(email);
  await context.setOffline(false);
  await page.waitForTimeout(1500);
  expect(linksFor(email)).toEqual([]);
  await askForLink(page, email);
  expect(linksFor(email)).toHaveLength(1);
});

test("a server failure is explained, and the address stays", async ({ page }) => {
  await page.route("**/api/v1/auth/magic-link", (route) => route.fulfill({ status: 500 }));
  await page.goto("/login");
  await page.getByLabel("Email address").fill("sarah@example.com");
  await page.getByRole("button", { name: "Email me a sign-in link" }).click();
  await expect(
    page.getByText("We couldn’t send the link just now. Please try again."),
  ).toBeVisible();
  await expect(page.getByLabel("Email address")).toHaveValue("sarah@example.com");
});

test("login has a privacy link, no password field, and 48px targets", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByRole("link", { name: /Privacy promises/ })).toHaveAttribute(
    "href",
    "/privacy",
  );
  await expect(page.locator("input[type=password]")).toHaveCount(0);
  const heights = await page
    .locator("main button, main input, footer a")
    .evaluateAll((all) => all.map((e) => e.getBoundingClientRect().height));
  expect(heights.every((height) => height >= 48)).toBe(true);
});
