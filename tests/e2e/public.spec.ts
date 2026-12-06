import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 } });

const axePath = path.join(process.cwd(), "node_modules/axe-core/axe.min.js");

/** axe-core over the whole page: every rule axe runs by default, WCAG 2.1 AA included. */
async function violations(page: Page) {
  await page.addScriptTag({ path: axePath });
  return page.evaluate(async () => {
    const axe = (
      window as unknown as {
        axe: { run: () => Promise<{ violations: { id: string; nodes: unknown[] }[] }> };
      }
    ).axe;
    const result = await axe.run();
    return result.violations.map((v) => `${v.id} (${v.nodes.length})`);
  });
}

for (const url of ["/", "/privacy"]) {
  test(`${url} has zero axe violations, and sets no cookie`, async ({ page, context }) => {
    const response = await page.goto(url);
    expect(response!.status()).toBe(200);
    expect(response!.headers()["set-cookie"]).toBeUndefined();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    expect(await violations(page)).toEqual([]);
    expect(await context.cookies()).toEqual([]);
    // Nothing pops up on load.
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });
}

test("readable without JavaScript, and the buttons go where they say", async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    javaScriptEnabled: false,
  });
  const page = await context.newPage();
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Everything about Mom or Dad — in 60 seconds." }),
  ).toBeVisible();
  await expect(
    page.getByText("Not a medical device. Not a substitute for 911. Not medical advice."),
  ).toBeVisible();
  // The headline is the Display size: 28px on 36px.
  const size = await page
    .getByRole("heading", { level: 1 })
    .evaluate((h) => [getComputedStyle(h).fontSize, getComputedStyle(h).lineHeight]);
  expect(size).toEqual(["28px", "36px"]);

  await page.getByRole("link", { name: "Read our privacy promises" }).click();
  await expect(page).toHaveURL("/privacy");
  await expect(page.getByRole("heading", { level: 2 })).toHaveText([
    "What we store",
    "How it is protected",
    "Who can see it",
    "Your rights",
  ]);
  await page.getByRole("link", { name: "Create your parent's card" }).click();
  await expect(page).toHaveURL("/login?next=/dashboard/parents/new/1");
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await context.close();
});
