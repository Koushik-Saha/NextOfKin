import { z } from "zod";
import { guarded } from "@/lib/auth/http";
import { requireSenior } from "@/lib/auth/session";
import { respondToCheckin } from "@/server/checkin-respond";

const headers = { "Cache-Control": "no-store" };
const bodySchema = z.object({ localDate: z.iso.date().optional() }).strict();

/**
 * Spec §4: the senior taps I'M OK. A link session only (the personal link or that morning's text
 * link): a text code is not enough to check in (D9). A second tap changes nothing and answers the
 * same; a tap kept from another day is refused, so it never answers for today.
 */
export const POST = guarded(async (request: Request) => {
  const session = await requireSenior({ door: ["link", "day"] });
  const body = bodySchema.safeParse(await request.json().catch(() => ({})));
  if (!body.success) return Response.json({ error: "invalid" }, { status: 400, headers });
  const result = await respondToCheckin(session.parentId, "link", new Date(), body.data.localDate);
  if (!result.ok) return Response.json({ error: result.reason }, { status: 409, headers });
  return Response.json(
    { state: "confirmed", at: result.at, atLabel: result.atLabel, localDate: result.localDate },
    { headers },
  );
});
