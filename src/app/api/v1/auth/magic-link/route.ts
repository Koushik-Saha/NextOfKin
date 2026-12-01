import { z } from "zod";
import { emailSchema } from "@/lib/validation/email";
import { requestMagicLink } from "@/server/auth";

const bodySchema = z.object({ email: emailSchema, next: z.string().optional() });
const headers = { "Cache-Control": "no-store" };

/** The last hop is the one our own host added; earlier entries can be written by the caller. */
function clientIp(request: Request): string | null {
  return request.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() || null;
}

export async function POST(request: Request) {
  const body = bodySchema.safeParse(await request.json().catch(() => null));
  // Says only that the text is not an email address, which the caller already knows.
  if (!body.success) return Response.json({ error: "invalid_email" }, { status: 400, headers });
  await requestMagicLink(body.data.email, clientIp(request), body.data.next);
  return Response.json({ sent: true }, { status: 202, headers });
}
