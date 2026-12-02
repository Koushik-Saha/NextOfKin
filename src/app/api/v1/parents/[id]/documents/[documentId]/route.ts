import { z } from "zod";
import { guarded } from "@/lib/auth/http";
import { requireMembership } from "@/lib/auth/session";
import { documentUrl } from "@/server/emergency-card";

/** Opens one of this parent's documents through a short-lived signed URL. Any member may. */
export const GET = guarded(
  async (
    _request: Request,
    { params }: RouteContext<"/api/v1/parents/[id]/documents/[documentId]">,
  ) => {
    const { id, documentId } = await params;
    await requireMembership(id, "viewer");
    const url = z.uuid().safeParse(documentId).success ? await documentUrl(id, documentId) : null;
    if (!url) return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
    return new Response(null, {
      status: 302,
      headers: { Location: url, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
    });
  },
);
