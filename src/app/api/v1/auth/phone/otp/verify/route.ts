import { z } from "zod";
import { clientIp } from "@/lib/auth/http";
import { OTP_LOCK_MINUTES } from "@/lib/auth/otp";
import { otpCodeSchema, phoneSchema } from "@/lib/validation/phone";
import { enterSeniorCode } from "@/server/senior";

const bodySchema = z.object({
  phone: phoneSchema,
  code: otpCodeSchema,
  person: z.uuid().optional(),
});
const headers = { "Cache-Control": "no-store" };

export async function POST(request: Request) {
  const body = bodySchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return Response.json({ error: "invalid_request" }, { status: 400, headers });
  const { phone, code, person } = body.data;
  const result = await enterSeniorCode(phone, code, clientIp(request), undefined, person);
  if (result.status === "ok") return Response.json({ ok: true }, { headers });
  // The code was right, and this phone belongs to more than one person.
  if (result.status === "choose") {
    return Response.json({ choose: result.people }, { status: 409, headers });
  }
  if (result.status === "wrong")
    return Response.json({ error: "wrong_code" }, { status: 401, headers });
  return Response.json(
    { error: "locked" },
    { status: 429, headers: { ...headers, "Retry-After": String(OTP_LOCK_MINUTES * 60) } },
  );
}
