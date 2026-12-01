import { z } from "zod";
import { clientIp } from "@/lib/auth/http";
import { OTP_LOCK_MINUTES } from "@/lib/auth/otp";
import { otpCodeSchema, phoneSchema } from "@/lib/validation/phone";
import { enterSeniorCode } from "@/server/senior";

const bodySchema = z.object({ phone: phoneSchema, code: otpCodeSchema });
const headers = { "Cache-Control": "no-store" };

export async function POST(request: Request) {
  const body = bodySchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return Response.json({ error: "invalid_request" }, { status: 400, headers });
  const result = await enterSeniorCode(body.data.phone, body.data.code, clientIp(request));
  if (result === "ok") return Response.json({ ok: true }, { headers });
  if (result === "wrong") return Response.json({ error: "wrong_code" }, { status: 401, headers });
  return Response.json(
    { error: "locked" },
    { status: 429, headers: { ...headers, "Retry-After": String(OTP_LOCK_MINUTES * 60) } },
  );
}
