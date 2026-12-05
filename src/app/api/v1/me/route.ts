import { z } from "zod";
import { guarded, readBody } from "@/lib/auth/http";
import { requireUser } from "@/lib/auth/session";
import { setOwnPhone } from "@/server/checkin-settings";
import { phoneSchema } from "@/lib/validation/phone";
import { PHONE_MESSAGE } from "@/lib/validation/parent";

const headers = { "Cache-Control": "no-store" };

export const GET = guarded(async () => {
  const { id, email, displayName } = await requireUser();
  return Response.json({ id, email, displayName }, { headers });
});

const meSchema = z
  .object({
    phone: z
      .string()
      .trim()
      .transform((value, context) => {
        if (!value) return null;
        const parsed = phoneSchema.safeParse(value);
        if (parsed.success) return parsed.data;
        context.addIssue({ code: "custom", message: PHONE_MESSAGE });
        return z.NEVER;
      }),
  })
  .strict();

/** Your own number, for alert texts (S13). Empty removes it. */
export const PATCH = guarded(async (request: Request) => {
  const user = await requireUser();
  const { phone } = await readBody(request, meSchema);
  await setOwnPhone(user, phone);
  return new Response(null, { status: 204, headers });
});
