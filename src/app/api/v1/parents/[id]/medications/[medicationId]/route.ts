import { z } from "zod";
import { guarded, readBody } from "@/lib/auth/http";
import { requireMembership } from "@/lib/auth/session";
import { medicationPatchSchema } from "@/lib/validation/parent";
import { updateMedication } from "@/server/medications";

type Context = RouteContext<"/api/v1/parents/[id]/medications/[medicationId]">;
const done = (found: boolean) =>
  new Response(null, { status: found ? 204 : 404, headers: { "Cache-Control": "no-store" } });
const isId = (value: string) => z.uuid().safeParse(value).success;

/** Edit it, stop it (`active: false`) or start it again (`active: true`). Only sent keys change. */
export const PATCH = guarded(async (request: Request, { params }: Context) => {
  const { id, medicationId } = await params;
  const { user } = await requireMembership(id, "admin");
  const patch = await readBody(request, medicationPatchSchema);
  return done(isId(medicationId) && (await updateMedication(id, user, medicationId, patch)));
});

/**
 * Spec §4 lists DELETE, but a medication is never hard-deleted (S10): DELETE stops it, exactly
 * like PATCH {active:false}. It stays in "No longer taking" and can be started again.
 */
export const DELETE = guarded(async (_request: Request, { params }: Context) => {
  const { id, medicationId } = await params;
  const { user } = await requireMembership(id, "admin");
  return done(
    isId(medicationId) && (await updateMedication(id, user, medicationId, { active: false })),
  );
});
