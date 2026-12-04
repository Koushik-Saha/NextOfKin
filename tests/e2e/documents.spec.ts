import { expect, test, type Page } from "@playwright/test";
import { signIn, sql } from "./family";

test.use({ viewport: { width: 390, height: 844 }, timezoneId: "America/Denver" });

// A 1×1 PNG and a one-page PDF, so the uploads really run.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
const PDF = Buffer.from(
  "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF",
);

/** Margaret, with a Medicare plan but no card photos yet. */
async function family(adminId: string) {
  const [parent] = await sql(
    `insert into parents (full_name, date_of_birth, primary_language)
     values ('Margaret Ellis', '1948-03-04', 'English') returning id`,
  );
  const [circle] = await sql("insert into circles (parent_id) values ($1) returning id", [
    parent.id,
  ]);
  await sql(
    "insert into memberships (circle_id, user_id, role, status) values ($1, $2, 'admin', 'active')",
    [circle.id, adminId],
  );
  await sql(
    "insert into insurance (parent_id, kind, plan_name) values ($1, 'medicare', 'Medicare')",
    [parent.id],
  );
  return { id: parent.id, circleId: circle.id as string };
}

const docsUrl = (id: string) => `/dashboard/parents/${id}/documents`;
async function drawn(page: Page) {
  await expect(page.getByRole("link", { name: "‹ Dashboard" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Documents" })).toBeVisible();
}
const group = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const docCount = async (id: string) =>
  (await sql("select count(*)::text as n from documents where parent_id = $1", [id]))[0].n;

async function addDocument(
  page: Page,
  kind: string,
  file: { name: string; mimeType: string; buffer: Buffer },
) {
  await page.getByRole("button", { name: "Add document" }).first().click();
  const form = page.getByRole("group", { name: "Add a document" });
  await form.getByLabel("Kind").selectOption({ label: kind });
  await form.getByLabel("Document file").setInputFiles(file);
  return form;
}

test("photograph the insurance card: it is in Documents and on the card", async ({ page }) => {
  const { id } = await family(await signIn(page));
  await page.goto(`/dashboard/parents/${id}/card/edit`);
  const insurance = page.locator("section", {
    has: page.getByRole("heading", { name: "Insurance", exact: true }),
  });
  await insurance
    .locator("input[type=file]")
    .first()
    .setInputFiles({ name: "card-front.png", mimeType: "image/png", buffer: PNG });
  await insurance.getByRole("button", { name: "Save Insurance" }).click();
  await expect(insurance.getByText("Saved ✓")).toBeVisible();

  await page.goto(docsUrl(id));
  await drawn(page);
  await expect(
    group(page, "Insurance").getByText("Insurance card — front", { exact: true }),
  ).toBeVisible();

  await page.goto(`/dashboard/parents/${id}/card`);
  const photo = page.getByRole("img", { name: "Insurance card, front" });
  await expect(photo).toBeVisible();
  await expect.poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1);
});

test("add a directive: grouped, badged as linked from the card, and the card links to it", async ({
  page,
}) => {
  const { id } = await family(await signIn(page));
  await page.goto(docsUrl(id));
  await drawn(page);
  await expect(
    page.getByText(
      "No documents yet. Of everything you could add, the insurance card and the advance directive are the two that matter in an emergency.",
    ),
  ).toBeVisible();

  const form = await addDocument(page, "Advance directive", {
    name: "directive.pdf",
    mimeType: "application/pdf",
    buffer: PDF,
  });
  // The name follows the kind until it is typed over.
  await expect(form.getByLabel("Name")).toHaveValue("Advance directive");
  await form.getByLabel("Kind").selectOption({ label: "ID" });
  await expect(form.getByLabel("Name")).toHaveValue("Photo ID");
  await form.getByLabel("Kind").selectOption({ label: "Advance directive" });
  await form.getByLabel("Name").fill("Signed directive 2024");
  await form.getByRole("button", { name: "Add document" }).click();

  const directives = group(page, "Advance directive");
  await expect(directives.getByText("Signed directive 2024", { exact: true })).toBeVisible();
  await expect(
    directives.getByText(/^Advance directive · Added [A-Z][a-z]{2} \d{1,2}$/),
  ).toBeVisible();
  await expect(directives.getByText("Linked from the emergency card")).toBeVisible();
  const [row] = await sql<{ content_type: string; title: string }>(
    "select content_type, title from documents where parent_id = $1",
    [id],
  );
  expect(row).toEqual({ content_type: "application/pdf", title: "Signed directive 2024" });

  // Tap: the full-screen viewer.
  await directives.getByRole("button", { name: /^Signed directive 2024/ }).click();
  const viewer = page.getByRole("dialog", { name: "Signed directive 2024" });
  await expect(viewer).toBeVisible();
  await expect(viewer.locator("iframe")).toHaveAttribute("title", "Signed directive 2024");
  await viewer.getByRole("button", { name: "Close" }).click();
  await expect(viewer).toBeHidden();

  await page.goto(`/dashboard/parents/${id}/card`);
  await expect(page.getByRole("link", { name: "See the signed directive" })).toBeVisible();
});

test("a file that can't be kept says why, with the exact words, and nothing is sent", async ({
  page,
}) => {
  const { id } = await family(await signIn(page));
  await page.goto(docsUrl(id));
  await drawn(page);
  const form = await addDocument(page, "Other", {
    name: "notes.zip",
    mimeType: "application/zip",
    buffer: Buffer.from("zip"),
  });
  await expect(
    form.getByText(
      "This file type can’t be added. Please choose a photo (JPEG, PNG, WebP or HEIC) or a PDF.",
    ),
  ).toBeVisible();
  await form.getByLabel("Document file").setInputFiles({
    name: "huge.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.alloc(15 * 1024 * 1024 + 1),
  });
  await expect(
    form.getByText("This file is too large. Please choose one under 15 MB."),
  ).toBeVisible();
  await form.getByLabel("Name").fill("Notes");
  await form.getByRole("button", { name: "Add document" }).click();
  await expect(
    form.getByText("This file is too large. Please choose one under 15 MB."),
  ).toBeVisible();
  expect(await docCount(id)).toBe("0");
});

test("a failed upload stays on screen with Retry, and Retry finishes it", async ({ page }) => {
  const { id } = await family(await signIn(page));
  await page.goto(docsUrl(id));
  await drawn(page);
  const form = await addDocument(page, "Insurance", {
    name: "card.png",
    mimeType: "image/png",
    buffer: PNG,
  });
  await page.route(/\/api\/dev\/storage\//, (route) =>
    route.request().method() === "PUT" ? route.abort() : route.continue(),
  );
  await form.getByRole("button", { name: "Add document" }).click();
  await expect(
    form.getByText("It didn’t upload. Your file is still here — tap Retry."),
  ).toBeVisible();
  await expect(form.getByText("card.png")).toBeVisible();
  await page.waitForTimeout(500);
  await expect(form.getByText("It didn’t upload.", { exact: false })).toBeVisible();
  expect(await docCount(id)).toBe("0");

  await page.unroute(/\/api\/dev\/storage\//);
  await form.getByRole("button", { name: "Retry" }).click();
  await expect(group(page, "Insurance").getByText("Insurance card", { exact: true })).toBeVisible();
  expect(await docCount(id)).toBe("1");
});

test("deleting asks first, then removes the document", async ({ page }) => {
  const { id } = await family(await signIn(page));
  await page.goto(docsUrl(id));
  await drawn(page);
  await (
    await addDocument(page, "ID", { name: "id.png", mimeType: "image/png", buffer: PNG })
  )
    .getByRole("button", { name: "Add document" })
    .click();
  await expect(group(page, "ID").getByText("Photo ID", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Delete Photo ID" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(
    "Delete Photo ID? The file is removed for good and can’t be brought back.",
  );
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect(await docCount(id)).toBe("1");

  await page.getByRole("button", { name: "Delete Photo ID" }).click();
  await dialog.getByRole("button", { name: "Delete Photo ID" }).click();
  await expect(group(page, "ID")).toHaveCount(0);
  expect(await docCount(id)).toBe("0");
});

test("a Viewer can open documents but not add or delete them", async ({ page, browser }) => {
  const { id, circleId } = await family(await signIn(page));
  await page.goto(docsUrl(id));
  await drawn(page);
  await (
    await addDocument(page, "Insurance", { name: "card.png", mimeType: "image/png", buffer: PNG })
  )
    .getByRole("button", { name: "Add document" })
    .click();
  await expect(group(page, "Insurance").getByText("Insurance card", { exact: true })).toBeVisible();

  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const viewer = await context.newPage();
  const viewerId = await signIn(viewer);
  await sql(
    "insert into memberships (circle_id, user_id, role, status) values ($1, $2, 'viewer', 'active')",
    [circleId, viewerId],
  );
  await viewer.goto(docsUrl(id));
  await drawn(viewer);
  await expect(
    group(viewer, "Insurance").getByText("Insurance card", { exact: true }),
  ).toBeVisible();
  await expect(viewer.getByRole("button", { name: "Add document" })).toHaveCount(0);
  await expect(viewer.getByRole("button", { name: /^Delete / })).toHaveCount(0);

  await group(viewer, "Insurance")
    .getByRole("button", { name: /^Insurance card/ })
    .click();
  const image = viewer.getByRole("dialog").getByRole("img", { name: "Insurance card" });
  await expect(image).toBeVisible();
  await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1);
  await context.close();
});

test("offline, what's on screen stays, and adding or deleting is paused with the reason", async ({
  page,
  context,
}) => {
  const { id } = await family(await signIn(page));
  await page.goto(docsUrl(id));
  await drawn(page);
  await (
    await addDocument(page, "Insurance", { name: "card.png", mimeType: "image/png", buffer: PNG })
  )
    .getByRole("button", { name: "Add document" })
    .click();
  const thumbnail = group(page, "Insurance").locator("img");
  await expect.poll(() => thumbnail.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1);

  await context.setOffline(true);
  await expect(
    page.getByText(
      "You’re offline. You can open what’s on screen, but adding and deleting documents is paused until you’re connected.",
    ),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Add document" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Delete Insurance card" })).toBeDisabled();
  expect(await thumbnail.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1);
  await context.setOffline(false);
  await expect(page.getByRole("button", { name: "Add document" })).toBeEnabled();
  expect(await docCount(id)).toBe("1");
});
