import { randomInt, randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, type Page } from "@playwright/test";
import { Client } from "pg";
import { DB_FILE, OUTBOX } from "./env";

// What the browser tests for a family's screens share: the test database and a real sign-in.

export async function sql<T = Record<string, string>>(
  text: string,
  values: unknown[] = [],
): Promise<T[]> {
  const client = new Client({ connectionString: readFileSync(DB_FILE, "utf8") });
  await client.connect();
  return client
    .query(text, values)
    .then((result) => result.rows as T[])
    .finally(() => client.end());
}

/** Signs in by the real email link and returns the new account's id. */
const randomAddress = () => `10.${randomInt(256)}.${randomInt(256)}.${randomInt(1, 255)}`;

export async function signIn(page: Page): Promise<string> {
  await page.goto("/login");
  const id = await signInHere(page);
  await expect(page).toHaveURL("/dashboard");
  return id;
}

/**
 * Finishes signing in from the sign-in page already on screen (which may carry a return address),
 * as a new account, by the real email link. Returns the account's id.
 */
export async function signInHere(page: Page): Promise<string> {
  const email = `${randomUUID()}@example.com`;
  // Each person signs in from their own address, as families do: the per-address limit (20 an
  // hour) is for one home or hospital, not for a whole test run from one computer.
  await page.context().setExtraHTTPHeaders({ "X-Forwarded-For": randomAddress() });
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("button", { name: "Email me a sign-in link" }).click();
  await expect(page.getByText("Check your inbox")).toBeVisible();
  const mail = readdirSync(OUTBOX)
    .map(
      (file) =>
        JSON.parse(readFileSync(path.join(OUTBOX, file), "utf8")) as { to: string; text: string },
    )
    .find((m) => m.to === email)!;
  await page.goto(/http\S+/.exec(mail.text)![0]);
  await expect(page).not.toHaveURL(/\/login|\/api\//);
  const [user] = await sql("select id from users where email = $1", [email]);
  return user.id;
}
