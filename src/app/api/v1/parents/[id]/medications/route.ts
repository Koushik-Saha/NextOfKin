import { guarded, readBody } from "@/lib/auth/http";
import { requireMembership } from "@/lib/auth/session";
import { medicationSchema } from "@/lib/validation/parent";
import { addMedication } from "@/server/parents";

export const POST = guarded(
  async (request: Request, { params }: RouteContext<"/api/v1/parents/[id]/medications">) => {
    const { id } = await params;
    const { user } = await requireMembership(id, "admin");
    const medicationId = await addMedication(id, user, await readBody(request, medicationSchema));
    return Response.json(
      { id: medicationId },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
  },
);
