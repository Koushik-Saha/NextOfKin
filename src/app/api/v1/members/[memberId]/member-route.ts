import { z } from "zod";
import type { ChangeResult } from "@/server/members";
import { membershipParent } from "@/server/members";

// What the /members/:id routes share. Each route still checks the caller itself.

export const headers = { "Cache-Control": "no-store" };

/** The parent this membership belongs to, or null for an id that isn't one. */
export async function parentOf(memberId: string): Promise<string | null> {
  return z.uuid().safeParse(memberId).success ? membershipParent(memberId) : null;
}

export const notFound = () => new Response(null, { status: 404, headers });

const MESSAGES: Record<Exclude<ChangeResult, "ok" | "not_found">, string> = {
  last_admin: "Every circle needs at least one Admin. Make someone else an Admin first.",
  senior: "Your parent stays in their own circle. They can ask for people to be removed.",
};

export function changeResponse(result: ChangeResult | "not_pending") {
  if (result === "ok") return new Response(null, { status: 204, headers });
  if (result === "not_found") return new Response(null, { status: 404, headers });
  if (result === "not_pending")
    return Response.json(
      { error: result, message: "This request was already answered." },
      { status: 409, headers },
    );
  return Response.json({ error: result, message: MESSAGES[result] }, { status: 409, headers });
}
