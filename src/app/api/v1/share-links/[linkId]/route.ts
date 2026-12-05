import { z } from "zod";
import { guarded } from "@/lib/auth/http";
import { requireMembership, requireUser } from "@/lib/auth/session";
import { revokeShareLink, shareLinkParent } from "@/server/share-links";

const headers = { "Cache-Control": "no-store" };

/** Revokes a link (Q5: any time). Only an Admin of the family it opens. */
export const DELETE = guarded(
  async (_request: Request, { params }: RouteContext<"/api/v1/share-links/[linkId]">) => {
    const { linkId } = await params;
    await requireUser();
    const parentId = z.uuid().safeParse(linkId).success ? await shareLinkParent(linkId) : null;
    if (!parentId) return new Response(null, { status: 404, headers });
    const { user } = await requireMembership(parentId, "admin");
    await revokeShareLink(parentId, user, linkId);
    return new Response(null, { status: 204, headers });
  },
);
