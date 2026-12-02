import { deleteResponse, patchResponse } from "@/app/api/v1/parents/card-rows";
import { guarded } from "@/lib/auth/http";
import { requireMembership } from "@/lib/auth/session";

type Context = RouteContext<"/api/v1/parents/[id]/emergency-contacts/[contactId]">;

/** Changes only the fields sent. 404 when the row is not this parent's. */
export const PATCH = guarded(async (request: Request, { params }: Context) => {
  const { id, contactId } = await params;
  const { user } = await requireMembership(id, "admin");
  return patchResponse("emergency-contacts", id, user, contactId, request);
});

/** Removes the row. 404 when it is not this parent's. */
export const DELETE = guarded(async (_request: Request, { params }: Context) => {
  const { id, contactId } = await params;
  const { user } = await requireMembership(id, "admin");
  return deleteResponse("emergency-contacts", id, user, contactId);
});
