import { z } from "zod";
import { GRACE_MINUTES } from "./parent";
import { timezoneSchema } from "./timezone";

// S13 (Step 11). Each control saves on its own, so every key is optional and only sent keys change.

const grace = z.union(
  GRACE_MINUTES.map((m) => z.literal(m)) as [
    z.ZodLiteral<60>,
    z.ZodLiteral<120>,
    z.ZodLiteral<240>,
  ],
  { message: "Please choose 1, 2 or 4 hours." },
);

export const checkinSettingsSchema = z
  .object({
    checkinTime: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Please choose a time, like 9:00 AM.")
      .optional(),
    graceMinutes: grace.optional(),
    smsPromptEnabled: z.boolean().optional(),
    missAlertsEnabled: z.boolean().optional(),
    /** The Admin's browser zone, kept only as the fallback until the senior's device reports one. */
    browserTimezone: timezoneSchema.optional(),
    /** Required with any change that leaves nobody to be told about a missed check-in. */
    confirmNoAlerts: z.literal(true).optional(),
  })
  .strict();

/** One switch in the alert matrix. "master" is an emergency contact's own on/off. */
export const preferenceSchema = z
  .object({
    target: z.enum(["member", "contact"]),
    id: z.uuid(),
    channel: z.enum(["push", "sms", "email", "master"]),
    enabled: z.boolean(),
    confirmNoAlerts: z.literal(true).optional(),
  })
  .strict();

/** GET /parents/:id/checkins?from&to. A year at most; the last 30 days when left out. */
export const historySchema = z
  .object({
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
  })
  .refine((range) => !range.from || !range.to || range.from <= range.to, {
    message: "from must not be after to",
  });
