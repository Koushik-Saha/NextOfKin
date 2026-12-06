import { expect, test } from "@playwright/test";

test("landing renders", async ({ page }) => {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { level: 1, name: "Everything about Mom or Dad — in 60 seconds." }),
  ).toBeVisible();
  await expect(page.getByText("NextOfKin", { exact: true })).toBeVisible();
});

test("health check responds ok", async ({ request }) => {
  const response = await request.get("/api/health");
  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({ ok: true });
});
