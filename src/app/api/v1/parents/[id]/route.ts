import { guarded, readBody } from "@/lib/auth/http";
import { requireMembership } from "@/lib/auth/session";
import { confirmSchema } from "@/lib/validation/confirm";
import { parentPatchSchema } from "@/lib/validation/parent";
import { deleteParent } from "@/server/deletion";
import { getParent, updateParent } from "@/server/parents";

type Context = RouteContext<"/api/v1/parents/[id]">;
const headers = { "Cache-Control": "no-store" };

export const GET = guarded(async (_request: Request, { params }: Context) => {
  const { id } = await params;
  await requireMembership(id, "viewer");
  return Response.json(await getParent(id), { headers });
});

export const PATCH = guarded(async (request: Request, { params }: Context) => {
  const { id } = await params;
  const { user } = await requireMembership(id, "admin");
  await updateParent(id, user, await readBody(request, parentPatchSchema));
  return Response.json(await getParent(id), { headers });
});

/**
 * Step 17: Admins only, with {"confirm":"DELETE"}. The profile vanishes for everyone now and its
 * share links die in the same step; everything is erased for good 30 days later.
 */
export const DELETE = guarded(async (request: Request, { params }: Context) => {
  const { id } = await params;
  const { user } = await requireMembership(id, "admin");
  await readBody(request, confirmSchema);
  const deleted = await deleteParent(id, user);
  if (!deleted) return Response.json({ error: "not_found" }, { status: 404, headers });
  return Response.json({ purgeAt: deleted.purgeAt }, { headers });
});
