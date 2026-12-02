import { guarded, readBody } from "@/lib/auth/http";
import { requireMembership } from "@/lib/auth/session";
import { parentPatchSchema } from "@/lib/validation/parent";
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
