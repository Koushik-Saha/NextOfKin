import { z } from "zod";

/**
 * Accepts a phone number the way people type it and returns E.164 (+12135550147), the only form that
 * is stored or compared. Ten digits are a US number; anything else needs its country code.
 */
export const phoneSchema = z
  .string()
  .max(32)
  .transform((text, context) => {
    const trimmed = text.trim();
    const digits = trimmed.replace(/[\s().\-]/g, "");
    if (/^\+[1-9]\d{7,14}$/.test(digits)) return digits;
    if (/^[2-9]\d{9}$/.test(digits)) return `+1${digits}`;
    if (/^1[2-9]\d{9}$/.test(digits)) return `+${digits}`;
    context.addIssue({ code: "custom", message: "invalid_phone" });
    return z.NEVER;
  });

export const otpCodeSchema = z
  .string()
  .transform((text) => text.replace(/\s/g, ""))
  .pipe(z.string().regex(/^\d{6}$/));
