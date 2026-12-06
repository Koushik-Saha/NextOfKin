import { guarded } from "@/lib/auth/http";
import { requireMembership } from "@/lib/auth/session";
import { exportCardPdf } from "@/server/exports";

/**
 * Step 16: the printable emergency card, for any member (Viewers included: printing the card is
 * reading it). Drawn on the server from the database. Page 1 is the fridge copy.
 */
export const GET = guarded(
  async (_request: Request, { params }: RouteContext<"/api/v1/parents/[id]/export.pdf">) => {
    const { id } = await params;
    const { user } = await requireMembership(id, "viewer");
    const made = await exportCardPdf(id, user);
    if (!made) return Response.json({ error: "not_found" }, { status: 404 });
    return new Response(new Uint8Array(made.pdf), {
      headers: {
        "Content-Type": "application/pdf",
        // Opens in the browser's own viewer, ready to print or save.
        "Content-Disposition": `inline; filename="${made.fileName}"`,
        "Cache-Control": "no-store",
      },
    });
  },
);
