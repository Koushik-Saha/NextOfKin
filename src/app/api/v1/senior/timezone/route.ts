import { z } from "zod";
import { guarded } from "@/lib/auth/http";
import { requireSenior } from "@/lib/auth/session";
import { timezoneSchema } from "@/lib/validation/timezone";
import { saveSeniorTimezone } from "@/server/senior";

const bodySchema = z.object({ timezone: timezoneSchema });
const headers = { "Cache-Control": "no-store" };

export const POST = guarded(async (request: Request) => {
  const session = await requireSenior();
  const body = bodySchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return Response.json({ error: "invalid_timezone" }, { status: 400, headers });
  await saveSeniorTimezone(session, body.data.timezone);
  return new Response(null, { status: 204, headers });
});
