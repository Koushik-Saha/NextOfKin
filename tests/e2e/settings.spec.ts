import { createHash, randomBytes } from "node:crypto";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { signIn, sql } from "./family";

test.use({ viewport: { width: 390, height: 844 }, timezoneId: "America/Denver" });

/** Margaret, Sarah as Admin, and a live share link that has been opened once. */
async function family(page: Page) {
  const adminId = await signIn(page);
  const [parent] = await sql(
    `insert into parents (full_name, date_of_birth, primary_language, senior_timezone)
     values ('Margaret Ellis', '1948-03-04', 'English', 'America/Denver') returning id`,
  );
  const [circle] = await sql("insert into circles (parent_id) values ($1) returning id", [
    parent.id,
  ]);
  await sql(
    "insert into memberships (circle_id, user_id, role, status) values ($1, $2, 'admin', 'active')",
    [circle.id, adminId],
  );
  const token = randomBytes(32).toString("base64url");
  const [link] = await sql(
    "insert into share_links (parent_id, token_hash) values ($1, $2) returning id",
    [parent.id, createHash("sha256").update(`share:${token}`).digest("base64url")],
  );
  await sql(
    "insert into audit_log (parent_id, action, share_link_id) values ($1, 'share_view', $2)",
    [parent.id, link.id],
  );
  return { id: parent.id as string, circleId: circle.id as string, adminId, token };
}

async function viewer(browser: Browser, circleId: string) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  const id = await signIn(page);
  await sql(
    "insert into memberships (circle_id, user_id, role, status) values ($1, $2, 'viewer', 'active')",
    [circleId, id],
  );
  return { page, context };
}

const settings = (id: string) => `/dashboard/parents/${id}/settings`;

test("S14 lists exports, share-link activity, the account and the danger zone", async ({
  page,
}) => {
  const f = await family(page);
  await page.goto("/dashboard");
  await page.getByRole("link", { name: /Settings & your data/ }).click();
  await expect(page).toHaveURL(settings(f.id));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Settings & your data");
  await expect(page.locator("main h2")).toHaveText([
    "Export",
    "Share-link activity",
    "Your account",
    "Danger zone",
  ]);
  await expect(page.getByText(/^[A-Z][a-z]{2} \d{1,2}:\d{2} [AP]M · public link$/)).toBeVisible();
  await expect(page.getByText("Signed in with an email link")).toBeVisible();

  // Export everything: made on the server, then saved as a file.
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: /Export everything \(JSON\)/ }).click();
  expect((await download).suggestedFilename()).toBe("margaret-ellis-nextofkin-export.json");
  await expect(page.getByText("Done — check your downloads.")).toBeVisible();

  const pdf = page.waitForEvent("download");
  await page.getByRole("button", { name: /Export the card \(PDF\)/ }).click();
  expect((await pdf).suggestedFilename()).toBe("margaret-ellis-emergency-card.pdf");
});

test("deleting the profile takes DELETE typed exactly, then kills the share link at once", async ({
  page,
}) => {
  const f = await family(page);
  await page.goto(settings(f.id));
  await page.getByRole("button", { name: "Delete Margaret’s profile" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("permanent: every record and file is erased for good");
  await expect(dialog).toContainText("every share link stops working at once");
  const confirm = dialog.getByRole("button", { name: "Delete Margaret’s profile" });
  for (const wrong of ["delete", "DELETE ", "DELET"]) {
    await dialog.getByLabel("Type DELETE to confirm").fill(wrong);
    await expect(confirm).toBeDisabled();
  }
  // Cancel changes nothing.
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect((await page.request.get(`/share/${f.token}`)).status()).toBe(200);

  await page.getByRole("button", { name: "Delete Margaret’s profile" }).click();
  await dialog.getByLabel("Type DELETE to confirm").fill("DELETE");
  await confirm.click();
  await expect(page).toHaveURL("/dashboard");
  await expect(page.getByText("Margaret Ellis")).toHaveCount(0);
  expect((await page.request.get(`/share/${f.token}`)).status()).toBe(404);
  const [row] = await sql("select deleted_at from parents where id = $1", [f.id]);
  expect(row.deleted_at).not.toBeNull();
});

test("the only Admin can't delete their account, and is told why", async ({ page }) => {
  const f = await family(page);
  await page.goto(settings(f.id));
  await page.getByRole("button", { name: "Delete my account" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Type DELETE to confirm").fill("DELETE");
  await dialog.getByRole("button", { name: "Delete my account" }).click();
  await expect(
    page.getByText(
      "You’re the only Admin for Margaret Ellis’s profile. Make someone else an Admin, or delete the profile, before you delete your account.",
    ),
  ).toBeVisible();
  expect(await sql("select id from users where id = $1", [f.adminId])).toHaveLength(1);
});

test("a Viewer can print and delete their own account, but nothing of the family's", async ({
  page,
  browser,
}) => {
  const f = await family(page);
  const david = await viewer(browser, f.circleId);
  await david.page.goto(settings(f.id));
  await expect(david.page.getByRole("button", { name: /Export the card \(PDF\)/ })).toBeVisible();
  await expect(david.page.getByRole("button", { name: /Export everything/ })).toHaveCount(0);
  await expect(david.page.getByText("Share-link activity")).toHaveCount(0);
  await expect(david.page.getByRole("button", { name: "Delete Margaret’s profile" })).toHaveCount(
    0,
  );

  await david.page.getByRole("button", { name: "Delete my account" }).click();
  const dialog = david.page.getByRole("dialog");
  await dialog.getByLabel("Type DELETE to confirm").fill("DELETE");
  await dialog.getByRole("button", { name: "Delete my account" }).click();
  await expect(david.page).toHaveURL("/");
  await david.page.goto("/dashboard");
  await expect(david.page).toHaveURL(/\/login/);
  await david.context.close();
});

test("offline, exports and deletes are blocked and the screen says why", async ({
  page,
  context,
}) => {
  const f = await family(page);
  await page.goto(settings(f.id));
  await expect(page.getByRole("button", { name: "Delete my account" })).toBeEnabled();
  await context.setOffline(true);
  await expect(
    page.getByText(
      "You’re offline. Exporting and deleting need a connection, so they’re off until you’re back online.",
    ),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Delete my account" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Delete Margaret’s profile" })).toBeDisabled();
  await expect(page.getByRole("button", { name: /Export everything/ })).toHaveCount(0);
  await expect(page.getByText("Needs a connection")).toHaveCount(2);
  await context.setOffline(false);
  await expect(page.getByRole("button", { name: /Export everything/ })).toBeVisible();
});

test("log out ends the session on this device", async ({ page }) => {
  await signIn(page);
  await page.getByRole("link", { name: "Your account" }).click();
  await expect(page).toHaveURL("/dashboard/settings");
  await page.getByRole("button", { name: /Log out/ }).click();
  await expect(page).toHaveURL("/login");
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/login/);
});
