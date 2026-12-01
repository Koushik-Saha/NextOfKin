import { after } from "next/server";
import { z } from "zod";
import { clientIp } from "@/lib/auth/http";
import { phoneSchema } from "@/lib/validation/phone";
import { requestSeniorCode } from "@/server/senior";

const bodySchema = z.object({ phone: phoneSchema });
const headers = { "Cache-Control": "no-store" };

export async function POST(request: Request) {
  const body = bodySchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return Response.json({ error: "invalid_phone" }, { status: 400, headers });
  const send = await requestSeniorCode(body.data.phone, clientIp(request));
  if (send) after(send);
  return Response.json({ sent: true }, { status: 202, headers });
}
