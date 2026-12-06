import { after } from "next/server";
import { guarded } from "@/lib/auth/http";
import { requireMembership } from "@/lib/auth/session";
import { emailJsonExport, exportIsLarge, exportJson } from "@/server/exports";

/**
 * Step 16 (Spec §4 data rights): everything kept about the parent, as one file. Admins only.
 * Step 17: with a large set of documents the answer is 202 at once, and the file is made after it
 * and emailed as a 24-hour signed link to the Admin who asked.
 */
export const GET = guarded(
  async (_request: Request, { params }: RouteContext<"/api/v1/parents/[id]/export.json">) => {
    const { id } = await params;
    const { user } = await requireMembership(id, "admin");
    if (await exportIsLarge(id)) {
      after(() =>
        emailJsonExport(id, user).catch((error: unknown) =>
          console.error("Emailed export failed", error),
        ),
      );
      return Response.json(
        { emailed: true, email: user.email },
        { status: 202, headers: { "Cache-Control": "no-store" } },
      );
    }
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
