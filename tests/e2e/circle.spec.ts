import { expect, test, type Browser, type Page } from "@playwright/test";
import { signIn, signInHere, sql } from "./family";

test.use({ viewport: { width: 390, height: 844 }, timezoneId: "America/Denver" });

/** Sarah's circle for Margaret, with the senior's own membership. */
async function family(adminId: string) {
  await sql("update users set display_name = 'Sarah' where id = $1", [adminId]);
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
  const [senior] = await sql(
    "insert into memberships (circle_id, role, status) values ($1, 'senior', 'active') returning id",
    [circle.id],
  );
  return { id: parent.id as string, circleId: circle.id as string, seniorId: senior.id as string };
}

const familyUrl = (id: string) => `/dashboard/parents/${id}/family`;
async function drawn(page: Page) {
  await expect(page.getByRole("heading", { name: "Family circle" })).toBeVisible();
  await expect(page.getByRole("region", { name: "People" })).toBeVisible();
}

/** Sarah makes an invite link on the Family circle screen and reads it off the page. */
async function makeInvite(page: Page, role: "Viewer" | "Admin", name: string) {
  await page.getByRole("button", { name: "Invite someone" }).click();
  const form = page.getByRole("group", { name: "Invite someone" });
  await form.getByText(role, { exact: true }).click();
  await form.getByLabel("Their name (optional)").fill(name);
  await form.getByRole("button", { name: "Create invite link" }).click();
  await expect(page.getByText(`Here is the invite link for ${name}.`)).toBeVisible();
  return (await page.getByText(/\/invite\//).textContent())!.trim();
}

async function newPerson(browser: Browser) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  return { context, page: await context.newPage() };
}

test("the full loop: invite as Viewer, accept with a second account, and see as a Viewer", async ({
  page,
  browser,
}) => {
  const { id } = await family(await signIn(page));
  await page.goto(familyUrl(id));
  await drawn(page);
  await expect(
    page.getByText(
      "It’s just you so far. Invite a brother, sister or neighbor, so someone else can open Margaret’s card in an emergency.",
    ),
  ).toBeVisible();
  const link = await makeInvite(page, "Viewer", "Tom");
  const invites = page.getByRole("region", { name: "Invites" });
  await expect(invites.getByText("Invited — waiting · Viewer")).toBeVisible();

  // Tom, signed out, opens the link, signs in, and comes back to accept.
  const tom = await newPerson(browser);
  await tom.page.goto(new URL(link).pathname);
  await expect(
    tom.page.getByText("Sarah invited you to Margaret’s circle as a Viewer."),
  ).toBeVisible();
  await expect(
    tom.page.getByText(
      "Viewers can see the emergency card, medications, and documents, but can’t change anything.",
    ),
  ).toBeVisible();
  await tom.page.getByRole("link", { name: "Sign in to accept" }).click();
  await expect(tom.page).toHaveURL(/\/login\?next=%2Finvite%2F/);
  const tomId = await signInHere(tom.page);
  await expect(tom.page).toHaveURL(new URL(link).pathname);
  await expect(tom.page.getByText(/^You’re signed in as: /)).toBeVisible();
  await tom.page.getByRole("button", { name: "Accept invite" }).click();
  await expect(tom.page).toHaveURL("/dashboard");

  // Tom's dashboard is a Viewer's: Margaret is there, the Admin's setup list is not.
  await expect(tom.page.getByText("Margaret Ellis").first()).toBeVisible();
  await expect(tom.page.getByText("Setup checklist")).toHaveCount(0);
  await tom.page.goto(`/dashboard/parents/${id}/card`);
  await expect(tom.page.getByRole("link", { name: "‹ Dashboard" })).toBeVisible();
  await expect(tom.page.getByRole("link", { name: "Edit" })).toHaveCount(0);
  await tom.page.goto(familyUrl(id));
  await drawn(tom.page);
  await expect(tom.page.getByRole("button", { name: "Invite someone" })).toHaveCount(0);
  await expect(tom.page.getByRole("button", { name: /^Remove |^Make / })).toHaveCount(0);

  const [row] = await sql<{ role: string; consent_at: Date | null }>(
    "select role, consent_at from memberships where user_id = $1",
    [tomId],
  );
  expect(row.role).toBe("viewer");
  expect(row.consent_at).not.toBeNull();

  // Sarah sees Tom with what a Viewer can see.
  await page.reload();
  const people = page.getByRole("region", { name: "People" });
  await expect(people.getByText("Can see: Card, medications, documents")).toBeVisible();
  await expect(
    people.getByText("Can see: Everything, including inviting and deleting"),
  ).toBeVisible();
  await tom.context.close();
});

test("changing a role explains it first; removing someone ends their access at once", async ({
  page,
  browser,
}) => {
  const { id } = await family(await signIn(page));
  await page.goto(familyUrl(id));
  await drawn(page);
  const link = await makeInvite(page, "Viewer", "Tom");
  const tom = await newPerson(browser);
  await tom.page.goto(new URL(link).pathname);
  await tom.page.getByRole("link", { name: "Sign in to accept" }).click();
  const tomId = await signInHere(tom.page);
  await sql("update users set display_name = 'Tom' where id = $1", [tomId]);
  await tom.page.getByRole("button", { name: "Accept invite" }).click();
  await expect(tom.page).toHaveURL("/dashboard");

  await page.reload();
  await page.getByRole("button", { name: "Make Admin" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(
    "Make Tom an Admin? They’ll be able to change everything, invite and remove people, and delete documents.",
  );
  await dialog.getByRole("button", { name: "Make Tom an Admin" }).click();
  await expect(page.getByText("Can see: Everything, including inviting and deleting")).toHaveCount(
    2,
  );

  // Tom's open page works, until Sarah removes him; his very next request is refused.
  await tom.page.goto(`/dashboard/parents/${id}/card`);
  await expect(tom.page.getByRole("link", { name: "Edit" })).toBeVisible();
  await page.getByRole("button", { name: "Remove Tom" }).click();
  await expect(dialog).toContainText(
    "Remove Tom from Margaret’s circle? They lose access right away. You can invite them again later.",
  );
  await dialog.getByRole("button", { name: "Remove Tom" }).click();
  await expect(page.getByRole("button", { name: "Remove Tom" })).toHaveCount(0);
  await tom.page.reload();
  await expect(tom.page.getByText(/could not be found|404/i).first()).toBeVisible();
  await tom.page.goto("/dashboard");
  await expect(tom.page.getByText("Margaret Ellis")).toHaveCount(0);
  await tom.context.close();
});

test("the senior's row says they can ask, and never offers to remove them", async ({ page }) => {
  const { id } = await family(await signIn(page));
  await page.goto(familyUrl(id));
  await drawn(page);
  await expect(
    page.getByText(
      "Margaret Ellis — this is their information; they can see who is here and ask for people to be removed.",
    ),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /Margaret/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Remove Sarah" })).toHaveCount(0);
  // The last Admin can't leave: the reason is shown, nothing changes.
  await page.getByRole("button", { name: "Leave circle" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Leave circle" }).click();
  await expect(
    page.getByText("Every circle needs at least one Admin. Make someone else an Admin first."),
  ).toBeVisible();
  await expect(page).toHaveURL(familyUrl(id));
});

test("Resend kills the old link; Revoke says whom to ask", async ({ page, browser }) => {
  const { id } = await family(await signIn(page));
  await page.goto(familyUrl(id));
  await drawn(page);
  const first = await makeInvite(page, "Viewer", "Ana");
  await page.getByRole("button", { name: "Resend" }).click();
  // The new link replaces the old one on screen.
  await expect(page.getByText(/\/invite\//)).not.toHaveText(first);
  const second = (await page.getByText(/\/invite\//).textContent())!.trim();

  const ana = await newPerson(browser);
  await ana.page.goto(new URL(first).pathname);
  await expect(
    ana.page.getByText("This invite link isn’t valid. Ask the person who sent it for a new one."),
  ).toBeVisible();

  await page.getByRole("button", { name: "Revoke invite" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Revoke invite" }).click();
  await expect(page.getByRole("region", { name: "Invites" })).toHaveCount(0);
  await ana.page.goto(new URL(second).pathname);
  await expect(
    ana.page.getByText("This invite link no longer works. Ask Sarah for a new invite link."),
  ).toBeVisible();
  await ana.context.close();
});

test("a used link opened by someone else shows both accounts and a way to switch", async ({
  page,
  browser,
}) => {
  const { id } = await family(await signIn(page));
  await page.goto(familyUrl(id));
  await drawn(page);
  const link = await makeInvite(page, "Viewer", "Tom");
  const tom = await newPerson(browser);
  await tom.page.goto(new URL(link).pathname);
  await tom.page.getByRole("link", { name: "Sign in to accept" }).click();
  await signInHere(tom.page);
  await tom.page.getByRole("button", { name: "Accept invite" }).click();
  await expect(tom.page).toHaveURL("/dashboard");

  const ana = await newPerson(browser);
  await signIn(ana.page);
  await ana.page.goto(new URL(link).pathname);
  await expect(ana.page.getByText("This invite link has already been used.")).toBeVisible();
  await expect(ana.page.getByText(/^Accepted by: .•••@example\.com$/)).toBeVisible();
  await expect(ana.page.getByText(/^You’re signed in as: .+@example\.com$/)).toBeVisible();
  await ana.page.getByRole("button", { name: "Use another account" }).click();
  await expect(ana.page).toHaveURL(/\/login\?next=%2Finvite%2F/);
  await tom.context.close();
  await ana.context.close();
});

test("a senior's request to remove someone waits for an Admin, who can act on it", async ({
  page,
  browser,
}) => {
  const { id, circleId, seniorId } = await family(await signIn(page));
  const tom = await newPerson(browser);
  const tomId = await signIn(tom.page);
  await sql("update users set display_name = 'Tom' where id = $1", [tomId]);
  const [membership] = await sql(
    "insert into memberships (circle_id, user_id, role, status) values ($1, $2, 'viewer', 'active') returning id",
    [circleId, tomId],
  );
  await sql(
    "insert into removal_requests (parent_id, requested_by_membership_id, target_membership_id) values ($1, $2, $3)",
    [id, seniorId, membership.id],
  );
  await page.goto(familyUrl(id));
  await drawn(page);
  await expect(page.getByText("Margaret asked to remove Tom from the circle.")).toBeVisible();
  // The banner's own button: Tom's card has a "Remove Tom" button too.
  await page
    .getByRole("status")
    .filter({ hasText: "Margaret asked to remove Tom from the circle." })
    .getByRole("button", { name: "Remove Tom" })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(
    "Remove Tom from Margaret’s circle, as Margaret asked? They lose access right away.",
  );
  await dialog.getByRole("button", { name: "Remove Tom" }).click();
  await expect(page.getByText("Margaret asked to remove Tom from the circle.")).toHaveCount(0);
  const [request] = await sql("select status from removal_requests where parent_id = $1", [id]);
  expect(request.status).toBe("done");
  await tom.context.close();
});
