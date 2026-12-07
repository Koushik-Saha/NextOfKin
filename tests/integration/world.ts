import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { POST as createParent } from "@/app/api/v1/parents/route";
import * as s from "@/db/schema";
import { createSession, setSessionCookie } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { openSeniorLink } from "@/server/senior";
import { jar } from "../support/cookie-jar";

// Step 21: what the critical-flow tests share. Each test file mocks next/headers with `jar`, so
// "who is calling" is just which cookie is in the jar.

export const db = getDb();
let phones = 1000;
/** A US number nobody else in this test file's database has. */
export const freshPhone = () => `+1213557${phones++}`;

export type Caller = { cookies: Record<string, string | undefined> };
/** Makes this caller the one the next request comes from. */
export const as = (caller: Caller | null) => void (jar.values = { ...(caller?.cookies ?? {}) });
export const nobody: Caller = { cookies: {} };

/** A signed-in account (a child), with its session cookie. */
export async function account(displayName: string, phone: string | null = null) {
  const [user] = await db
    .insert(s.users)
    .values({
      email: `${displayName.toLowerCase()}-${randomUUID()}@example.com`,
      displayName,
      phone,
    })
    .returning();
  jar.clear();
  await setSessionCookie(await createSession(db, user.id));
  return { user, cookies: { ...jar.values } };
}
export type Account = Awaited<ReturnType<typeof account>>;

/**
 * Margaret's circle as the app builds it: Sarah creates her (Admin), Tom joins as a Viewer, and
 * Margaret opens her personal link (a senior session). Paul is signed in but in no circle.
 */
export async function family() {
  const sarah = await account("Sarah", freshPhone());
  as(sarah);
  const created = await createParent(
    new Request("http://localhost/api/v1/parents", {
      method: "POST",
      body: JSON.stringify({
        fullName: "Margaret Ellis",
        dateOfBirth: "1948-03-04",
        primaryLanguage: "English",
      }),
    }),
  );
  const { id, seniorLink } = (await created.json()) as { id: string; seniorLink: string };
  const [circle] = await db.select().from(s.circles).where(eq(s.circles.parentId, id));
  const tom = await account("Tom", freshPhone());
  const [tomMember] = await db
    .insert(s.memberships)
    .values({ circleId: circle.id, userId: tom.user.id, role: "viewer", status: "active" })
    .returning();
  const paul = await account("Paul");
  const token = new URL(seniorLink).pathname.split("/").at(-1)!;
  jar.clear();
  if (!(await openSeniorLink(token))) throw new Error("the personal link did not open");
  const margaret = { cookies: { ...jar.values } };
  const [senior] = await db
    .select()
    .from(s.memberships)
    .where(eq(s.memberships.circleId, circle.id))
    .then((rows) => rows.filter((row) => row.role === "senior"));
  jar.clear();
  return { id, circleId: circle.id, sarah, tom, tomMember, paul, margaret, senior, token };
}
export type Family = Awaited<ReturnType<typeof family>>;

type Handler = (request: Request, context: { params: Promise<object> }) => Promise<Response>;

/** Calls a route handler the way Next does: a Request, and the route's params. */
export function call(
  handler: unknown,
  method: string,
  path: string,
  params: object = {},
  body?: unknown,
  headers: Record<string, string> = {},
) {
  const init: RequestInit = { method, headers: { "content-type": "application/json", ...headers } };
  if (body !== undefined && method !== "GET" && method !== "HEAD") init.body = JSON.stringify(body);
  return (handler as Handler)(new Request(new URL(path, "http://localhost:3000"), init), {
    params: Promise.resolve(params),
  });
}
