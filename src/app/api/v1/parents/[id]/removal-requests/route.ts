import { z } from "zod";
import { guarded, HttpError, readBody } from "@/lib/auth/http";
import { requireMembership, requireSenior } from "@/lib/auth/session";
import { createRemovalRequest, pendingRequests } from "@/server/removal-requests";

type Context = RouteContext<"/api/v1/parents/[id]/removal-requests">;
const headers = { "Cache-Control": "no-store" };
const bodySchema = z.object({ targetMembershipId: z.uuid() }).strict();

/** Admins: the senior's pending requests (the S12 items, Step 10, answer them). */
export const GET = guarded(async (_request: Request, { params }: Context) => {
  const { id } = await params;
  await requireMembership(id, "admin");
  return Response.json(await pendingRequests(id), { headers });
});

/**
 * The senior asks for someone to be removed (decision Q3): a request, never a removal. Their own
 * circle only, through either door. A duplicate, or the last Admin, is refused even when the
 * screen is bypassed.
 */
export const POST = guarded(async (request: Request, { params }: Context) => {
  const { id } = await params;
  const session = await requireSenior();
  if (session.parentId !== id) throw new HttpError(403);
  const { targetMembershipId } = await readBody(request, bodySchema);
  const result = await createRemovalRequest(session, targetMembershipId);
  if (result === "ok") return Response.json({ state: "pending" }, { status: 201, headers });
  if (result === "not_found") return new Response(null, { status: 404, headers });
  return Response.json({ error: result }, { status: 409, headers });
});
