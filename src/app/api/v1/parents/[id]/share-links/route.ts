import { z } from "zod";
import { guarded, readBody } from "@/lib/auth/http";
import { requireMembership } from "@/lib/auth/session";
import { createShareLink, listShareLinks } from "@/server/share-links";

type Context = RouteContext<"/api/v1/parents/[id]/share-links">;
const headers = { "Cache-Control": "no-store" };
const DAY = 86_400_000;

/** Q5: 30 days unless another expiry is asked for, which must be in the next year. */
const bodySchema = z
  .object({
    expiresAt: z.iso
      .datetime({ offset: true })
      .transform((value) => new Date(value))
      .refine((date) => date.getTime() > Date.now(), "Please choose a time in the future.")
      .refine((date) => date.getTime() <= Date.now() + 366 * DAY, "A link can last a year at most.")
      .optional(),
  })
  .strict();

/** Admins: the links that still work, with who made each, its expiry and when it was last opened. */
export const GET = guarded(async (_request: Request, { params }: Context) => {
  const { id } = await params;
  await requireMembership(id, "admin");
  return Response.json(await listShareLinks(id), { headers });
});

/** A new link, its token in this answer only (only the hash is kept). Admins only. */
export const POST = guarded(async (request: Request, { params }: Context) => {
  const { id } = await params;
  const { user } = await requireMembership(id, "admin");
  const { expiresAt } = await readBody(request, bodySchema);
  const link = await createShareLink(id, user, expiresAt);
  return Response.json(link, { status: 201, headers });
});
