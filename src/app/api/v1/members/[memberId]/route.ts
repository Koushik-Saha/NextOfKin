import { guarded, readBody } from "@/lib/auth/http";
import { requireMembership, requireUser } from "@/lib/auth/session";
import { roleSchema } from "@/lib/validation/parent";
import { changeRole, removeMember } from "@/server/members";
import { changeResponse, notFound, parentOf } from "./member-route";

type Context = RouteContext<"/api/v1/members/[memberId]">;

/** Spec §4: change someone's role. Admins only; takes effect on their next request. */
export const PATCH = guarded(async (request: Request, { params }: Context) => {
  const { memberId } = await params;
  await requireUser();
  const parentId = await parentOf(memberId);
  if (!parentId) return notFound();
  const { user } = await requireMembership(parentId, "admin");
  const { role } = await readBody(request, roleSchema);
  return changeResponse(await changeRole(parentId, user, memberId, role));
});

/**
 * Spec §4: remove someone, or revoke a waiting invite. Admins only. The senior never calls this
 * and is never removed by it (decision Q3: they ask, an Admin acts; Step 14).
 */
export const DELETE = guarded(async (_request: Request, { params }: Context) => {
  const { memberId } = await params;
  await requireUser();
  const parentId = await parentOf(memberId);
  if (!parentId) return notFound();
  const { user } = await requireMembership(parentId, "admin");
  return changeResponse(await removeMember(parentId, user, memberId));
});
