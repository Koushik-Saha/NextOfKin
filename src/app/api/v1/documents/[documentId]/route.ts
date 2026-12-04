import { z } from "zod";
import { guarded } from "@/lib/auth/http";
import { requireMembership, requireUser } from "@/lib/auth/session";
import { documentParent, removeDocument } from "@/server/documents";

const headers = { "Cache-Control": "no-store" };

/** Spec §4: removes the document and its file for good. Only an Admin of its parent may. */
export const DELETE = guarded(
  async (_request: Request, { params }: RouteContext<"/api/v1/documents/[documentId]">) => {
    const { documentId } = await params;
    await requireUser();
    const parentId = z.uuid().safeParse(documentId).success
      ? await documentParent(documentId)
      : null;
    if (!parentId) return new Response(null, { status: 404, headers });
    const { user } = await requireMembership(parentId, "admin");
    const removed = await removeDocument(parentId, user, documentId);
    return new Response(null, { status: removed ? 204 : 404, headers });
  },
);
