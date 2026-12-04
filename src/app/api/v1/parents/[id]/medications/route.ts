import { guarded, readBody } from "@/lib/auth/http";
import { requireMembership } from "@/lib/auth/session";
import { medicationSchema } from "@/lib/validation/parent";
import { addMedication, getMedications } from "@/server/medications";

type Context = RouteContext<"/api/v1/parents/[id]/medications">;
const headers = { "Cache-Control": "no-store" };

/** S10: active medications, then the ones no longer taken, with who changed the list last. */
export const GET = guarded(async (_request: Request, { params }: Context) => {
  const { id } = await params;
  await requireMembership(id, "viewer");
  const list = await getMedications(id);
  if (!list) return new Response(null, { status: 404, headers });
  return Response.json(list, { headers });
});

export const POST = guarded(async (request: Request, { params }: Context) => {
  const { id } = await params;
  const { user } = await requireMembership(id, "admin");
  const medicationId = await addMedication(id, user, await readBody(request, medicationSchema));
  return Response.json({ id: medicationId }, { status: 201, headers });
});
