import { guarded } from "@/lib/auth/http";
import { requireMembership } from "@/lib/auth/session";
import { exportJson } from "@/server/exports";

/** Step 16 (Spec §4 data rights): everything kept about the parent, as one file. Admins only. */
export const GET = guarded(
  async (_request: Request, { params }: RouteContext<"/api/v1/parents/[id]/export.json">) => {
    const { id } = await params;
    const { user } = await requireMembership(id, "admin");
    const made = await exportJson(id, user);
    if (!made) return Response.json({ error: "not_found" }, { status: 404 });
    return new Response(JSON.stringify(made.data, null, 2), {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="${made.fileName}"`,
        "Cache-Control": "no-store",
      },
    });
  },
);
