import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 } });
test.beforeEach(async ({ page }) => {
  await page.goto("/dev/ui");
});

const NAMES = [
  "Btn",
  "Field",
  "StatusChip",
  "Banner",
  "CardSection",
  "ListRow",
  "Dialog",
  "ProgressSteps",
  "EmptyState",
  "ShareSheet",
  "PhotoSlot",
  "Skeleton",
];

test("shows all 12 components and fits a phone", async ({ page }) => {
  const names = await page
    .locator("[data-component]")
    .evaluateAll((all) => all.map((e) => e.getAttribute("data-component")));
  expect(names).toEqual(NAMES);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("tokens reach the browser", async ({ page }) => {
  const css = (selector: string, property: string) =>
    page
      .locator(selector)
      .first()
      .evaluate((e, p) => getComputedStyle(e).getPropertyValue(p), property);
  expect(await css("body", "font-family")).toContain("Public Sans");
  expect(await css("body", "background-color")).toBe("rgb(251, 248, 243)");
  const btn = (state: string) => `[data-component=Btn] [data-state="${state}"] button`;
  expect(await css(btn("primary"), "background-color")).toBe("rgb(11, 99, 85)");
  expect(await css(btn("primary"), "box-shadow")).toContain("rgba(27, 36, 32, 0.1) 0px 3px 6px");
  expect(await css(btn("primary"), "border-radius")).toBe("12px");
  expect(await css(btn("primary · pressed"), "background-color")).toBe("rgb(9, 89, 77)");
  expect(await css("[data-component=ListRow] > button", "box-shadow")).toContain(
    "rgba(27, 36, 32, 0.07) 0px 1px 2px",
  );
  const focused = '[data-component=Field] [data-state="focused"] input';
  expect(await css(focused, "border-top-width")).toBe("2px");
  expect(await css(focused, "border-top-color")).toBe("rgb(11, 99, 85)");
});

test("heights match the docs", async ({ page }) => {
  const height = async (selector: string) =>
    (await page.locator(selector).first().boundingBox())!.height;
  const state = (component: string, name: string) =>
    `[data-component=${component}] [data-state="${name}"]`;
  expect(await height(`${state("Btn", "primary")} button`)).toBe(52);
  expect(await height(`${state("Btn", "primary · senior")} button`)).toBe(56);
  expect(await height(`${state("Btn", "hero (60px)")} button`)).toBe(60);
  expect(await height(`${state("Field", "default")} input`)).toBe(54);
  expect(await height(`${state("Field", "compact")} input`)).toBe(48);
  expect(await height(`${state("Field", "senior")} input`)).toBe(56);
  expect(await height("[data-component=StatusChip] span")).toBe(28);
  expect(await height(`${state("Btn", "hero · senior")} button`)).toBe(60);
  expect(await height("[data-component=ShareSheet] li button")).toBe(56);
  expect(await height("[data-component=PhotoSlot] button")).toBe(84);
  const rows = page.locator("[data-component=ListRow] > *:not(h2)");
  const heights = await rows.evaluateAll((all) => all.map((e) => e.getBoundingClientRect().height));
  expect(heights).toEqual([60, 60, 60, 54, 64, 60]);
});

test("every control has words and a 48px touch target", async ({ page }) => {
  const problems = await page.locator("main button, main a").evaluateAll((all) =>
    all.flatMap((e) => {
      const box = e.getBoundingClientRect();
      const before = getComputedStyle(e, "::before");
      const extra = before.position === "absolute" ? -2 * parseFloat(before.top) : 0;
      const found = [];
      if (!e.textContent?.trim()) found.push("no text");
      if (box.height + extra < 48 || box.width < 48)
        found.push(`${box.width}x${box.height + extra}`);
      return found.map((problem) => `${e.textContent}: ${problem}`);
    }),
  );
  expect(problems).toEqual([]);
});

test("loading and disabled buttons block taps and the keyboard", async ({ page }) => {
  const section = page.locator("[data-component=Btn]");
  for (const button of await section
    .locator('button[aria-disabled="true"], button:disabled')
    .all()) {
    await button.click({ force: true });
  }
  await section.locator('[data-state="primary · loading"] button').press("Enter");
  await expect(page.getByTestId("blocked-taps")).toHaveText("0");
});

test("a senior button is the same size while it works", async ({ page }) => {
  const dialog = page.locator("[data-component=Dialog]");
  const size = async (state: string) =>
    (await dialog
      .locator(`[data-state="${state}"]`)
      .getByRole("button", { name: "Send request" })
      .boundingBox())!;
  const [idle, busy] = [await size("senior"), await size("senior · loading")];
  expect([busy.width, busy.height]).toEqual([idle.width, idle.height]);
  const sheets = await dialog
    .locator('[data-state^="senior"] > div')
    .evaluateAll((all) => all.map((e) => e.getBoundingClientRect().height));
  expect(sheets[0]).toBe(sheets[1]);
});

test("dialog: Escape cancels, twice in a row", async ({ page }) => {
  for (let i = 0; i < 2; i++) {
    await page.getByRole("button", { name: "Open confirm dialog" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(page.getByTestId("dialog-result")).toHaveText("cancelled");
  }
});

test("typed dialog unlocks only on the exact word and forgets it on close", async ({ page }) => {
  const open = page.getByRole("button", { name: "Open typed dialog" });
  const dialog = page.getByRole("dialog");
  await open.click();
  const confirm = dialog.getByRole("button", { name: "Delete Margaret’s profile" });
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel("Type DELETE to confirm").fill("delete");
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel("Type DELETE to confirm").fill("DELETE");
  await expect(confirm).toBeEnabled();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await open.click();
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel("Type DELETE to confirm").fill("DELETE");
  await confirm.click();
  await expect(page.getByTestId("dialog-result")).toHaveText("confirmed");
});

test("completed steps go back; future steps are not tappable", async ({ page }) => {
  const steps = page.locator('[data-component=ProgressSteps] [data-state="interactive"]');
  await expect(steps.getByRole("button")).toHaveCount(2);
  await steps.getByRole("button", { name: "Go back to step 1" }).click();
  await expect(steps).toContainText("Step 1 of 5 — Profile");
});

test("skeletons swap in place with no layout jump", async ({ page }) => {
  const swaps = page.locator('[data-component=Skeleton] [data-state*="swap"]');
  const heights = () =>
    swaps.evaluateAll((all) => all.map((e) => e.getBoundingClientRect().height));
  const before = await heights();
  await page.getByRole("button", { name: "Show content" }).click();
  await expect(swaps.first()).toContainText("Pharmacy");
  expect(await heights()).toEqual(before);
});

test("shows every state, including the hard-to-reach ones", async ({ page }) => {
  const expected: Record<string, string[]> = {
    Btn: [
      ...["primary", "call", "alert-solid", "secondary", "danger"].flatMap((variant) =>
        [
          "",
          " · pressed",
          " · loading",
          " · senior",
          " · senior · pressed",
          " · senior · loading",
        ].map((suffix) => variant + suffix),
      ),
      "disabled",
      "disabled · senior",
      "hero (60px)",
      "hero · senior",
    ],
    Field: [
      "default",
      "focused",
      "with hint",
      "error",
      "error · focused",
      "compact",
      "senior",
      "senior · focused",
      "senior · error",
    ],
    Banner: [
      "alert, unresolved",
      "alert, solid action",
      "alert, actions pressed",
      "alert, resolved",
    ],
    CardSection: [
      "allergies",
      "allergies, none recorded",
      "default, with a missing value",
      "identity",
    ],
    Dialog: [
      "confirm-destructive",
      "confirm-destructive · loading",
      "typed-confirm",
      "typed-confirm · unlocked",
      "typed-confirm · loading",
      "senior",
      "senior · loading",
    ],
    ProgressSteps: ["interactive", "first step", "last step"],
    ShareSheet: ["active link", "rows pressed"],
  };
  for (const [component, states] of Object.entries(expected)) {
    const shown = await page
      .locator(`[data-component=${component}] [data-state]`)
      .evaluateAll((all) => all.map((e) => e.getAttribute("data-state")));
    expect(shown).toEqual(expect.arrayContaining(states));
  }
  const action = (state: string) =>
    page.locator(`[data-component=Dialog] [data-state="${state}"]`).getByRole("button").last();
  await expect(action("typed-confirm")).toBeDisabled();
  await expect(action("typed-confirm · unlocked")).toBeEnabled();
  await expect(action("typed-confirm · loading")).toHaveText("Working…");
});
