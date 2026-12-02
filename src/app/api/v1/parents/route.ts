import { guarded, readBody } from "@/lib/auth/http";
import { requireUser } from "@/lib/auth/session";
import { profileSchema } from "@/lib/validation/parent";
import { createParent, listParents } from "@/server/parents";

const headers = { "Cache-Control": "no-store" };

export const GET = guarded(async () => {
  const user = await requireUser();
  return Response.json({ parents: await listParents(user.id) }, { headers });
});

/** The senior's link is in this answer only. It is never stored, and no other request returns it. */
export const POST = guarded(async (request: Request) => {
  const user = await requireUser();
  const created = await createParent(user, await readBody(request, profileSchema));
  return Response.json(created, { status: 201, headers });
});
