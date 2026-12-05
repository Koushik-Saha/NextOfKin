import { and, eq } from "drizzle-orm";
import type { z } from "zod";
import { pushSubscriptions } from "@/db/schema";
import type { CurrentUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import type { pushSubscriptionSchema } from "@/lib/validation/alerts";

/**
 * Remembers this device for push. A device that someone else had registered (a shared tablet)
 * now belongs to whoever turned alerts on last.
 */
export async function savePushDevice(
  user: CurrentUser,
  device: z.output<typeof pushSubscriptionSchema>,
) {
  await getDb()
    .insert(pushSubscriptions)
    .values({ userId: user.id, endpoint: device.endpoint, ...device.keys })
    .onConflictDoUpdate({
      target: pushSubscriptions.endpoint,
      set: { userId: user.id, ...device.keys, updatedAt: new Date() },
    });
}

export async function forgetPushDevice(user: CurrentUser, endpoint: string) {
  await getDb()
    .delete(pushSubscriptions)
    .where(and(eq(pushSubscriptions.userId, user.id), eq(pushSubscriptions.endpoint, endpoint)));
}
