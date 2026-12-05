import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { sendNotification, WebPushError } from "web-push";

// Web Push (VAPID) to the family's own devices (Step 13). Wrapped here so the vendor stays swappable.

export type PushSubscription = { endpoint: string; p256dh: string; auth: string };
export type PushMessage = {
  title: string;
  body: string;
  /** Where tapping the notification goes. */
  url: string;
  /** Set on miss alerts: the "I'm handling this" button acknowledges this check-in. */
  acknowledge?: { checkinId: string; parentId: string };
  tag?: string;
};

/** The key the browser needs to subscribe, or null when push is not configured. */
export function vapidPublicKey(): string | null {
  const key = process.env.VAPID_PUBLIC_KEY;
  return key && !key.startsWith("replace") ? key : null;
}

/** "gone" when the device has unsubscribed: its subscription should be forgotten. */
export async function sendPush(
  subscription: PushSubscription,
  message: PushMessage,
): Promise<"sent" | "gone"> {
  // Tests read pushes from this folder instead of sending them. Never honored in production.
  const outbox = process.env.PUSH_OUTBOX_DIR;
  if (outbox && process.env.NODE_ENV !== "production") {
    await mkdir(outbox, { recursive: true });
    await writeFile(
      path.join(outbox, `${Date.now()}-${randomUUID()}.json`),
      JSON.stringify({ endpoint: subscription.endpoint, ...message }),
    );
    return "sent";
  }
  const { VAPID_PRIVATE_KEY, VAPID_SUBJECT } = process.env;
  const publicKey = vapidPublicKey();
  if (!publicKey || !VAPID_PRIVATE_KEY || !VAPID_SUBJECT)
    throw new Error("Web Push is not configured");
  try {
    await sendNotification(
      {
        endpoint: subscription.endpoint,
        keys: { p256dh: subscription.p256dh, auth: subscription.auth },
      },
      JSON.stringify(message),
      {
        vapidDetails: { subject: VAPID_SUBJECT, publicKey, privateKey: VAPID_PRIVATE_KEY },
        TTL: 60 * 60,
        urgency: "high",
      },
    );
    return "sent";
  } catch (error) {
    if (error instanceof WebPushError && (error.statusCode === 404 || error.statusCode === 410))
      return "gone";
    throw error;
  }
}
