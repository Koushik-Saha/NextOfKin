import { z } from "zod";
import { guarded, readBody } from "@/lib/auth/http";
import { requireMembership } from "@/lib/auth/session";
import { stopMedication } from "@/server/parents";

type Context = RouteContext<"/api/v1/parents/[id]/medications/[medicationId]">;

/** The only change for now is stopping it. Stopping never deletes: it moves to history. */
export const PATCH = guarded(async (request: Request, { params }: Context) => {
  const { id, medicationId } = await params;
  const { user } = await requireMembership(id, "admin");
  await readBody(request, z.object({ active: z.literal(false) }).strict());
  const stopped =
    z.uuid().safeParse(medicationId).success && (await stopMedication(id, user, medicationId));
  return new Response(null, {
    status: stopped ? 204 : 404,
    headers: { "Cache-Control": "no-store" },
  });
});
