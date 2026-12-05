import { z } from "zod";

// S15 (Step 13). The chips' wording lives with the screen; these are only their stored values.

export const resolveSchema = z
  .object({
    resolution: z.enum(["reached_by_phone", "neighbor_checked", "false_alarm"], {
      message: "Please choose what happened.",
    }),
    note: z
      .string()
      .trim()
      .max(500, "Please keep this under 500 characters.")
      .transform((value) => value || null)
      .nullable()
      .optional(),
  })
  .strict();

/** What a browser hands over when it turns on alerts (PushSubscription.toJSON()). */
export const pushSubscriptionSchema = z
  .object({
    endpoint: z.url({ protocol: /^https$/ }).max(1000),
    keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }),
  })
  .strip();
