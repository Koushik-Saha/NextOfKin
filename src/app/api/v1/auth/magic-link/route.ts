import { z } from "zod";
import { clientIp } from "@/lib/auth/http";
import { emailSchema } from "@/lib/validation/email";
import { requestMagicLink } from "@/server/auth";

const bodySchema = z.object({ email: emailSchema, next: z.string().optional() });
const headers = { "Cache-Control": "no-store" };

export async function POST(request: Request) {
  const body = bodySchema.safeParse(await request.json().catch(() => null));
  // Says only that the text is not an email address, which the caller already knows.
  if (!body.success) return Response.json({ error: "invalid_email" }, { status: 400, headers });
  await requestMagicLink(body.data.email, clientIp(request), body.data.next);
  return Response.json({ sent: true }, { status: 202, headers });
}
