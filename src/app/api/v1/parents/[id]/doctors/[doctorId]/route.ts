import { deleteResponse, patchResponse } from "@/app/api/v1/parents/card-rows";
import { guarded } from "@/lib/auth/http";
import { requireMembership } from "@/lib/auth/session";

type Context = RouteContext<"/api/v1/parents/[id]/doctors/[doctorId]">;

/** Changes only the fields sent. 404 when the row is not this parent's. */
export const PATCH = guarded(async (request: Request, { params }: Context) => {
  const { id, doctorId } = await params;
  const { user } = await requireMembership(id, "admin");
  return patchResponse("doctors", id, user, doctorId, request);
});

/** Removes the row. 404 when it is not this parent's. */
export const DELETE = guarded(async (_request: Request, { params }: Context) => {
  const { id, doctorId } = await params;
  const { user } = await requireMembership(id, "admin");
  return deleteResponse("doctors", id, user, doctorId);
});
