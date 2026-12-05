import { z } from "zod";
import { guarded, readBody } from "@/lib/auth/http";
import { requireUser } from "@/lib/auth/session";
import { pushSubscriptionSchema } from "@/lib/validation/alerts";
import { forgetPushDevice, savePushDevice } from "@/server/push-devices";

const headers = { "Cache-Control": "no-store" };

/** This device, for miss alerts by push (Step 13): stored per account and device. */
export const POST = guarded(async (request: Request) => {
  const user = await requireUser();
  await savePushDevice(user, await readBody(request, pushSubscriptionSchema));
  return new Response(null, { status: 204, headers });
});

/** Turns push off for this device. */
export const DELETE = guarded(async (request: Request) => {
  const user = await requireUser();
  const { endpoint } = await readBody(request, z.object({ endpoint: z.string().max(1000) }));
  await forgetPushDevice(user, endpoint);
  return new Response(null, { status: 204, headers });
});
