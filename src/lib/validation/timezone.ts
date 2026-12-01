import { z } from "zod";

/** An IANA name such as America/Los_Angeles. Plain offsets are refused: they ignore daylight saving. */
export const timezoneSchema = z
  .string()
  .max(64)
  .regex(/^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+)*$/)
  .refine((timeZone) => {
    try {
      return Boolean(new Intl.DateTimeFormat("en-US", { timeZone }));
    } catch {
      return false;
    }
  });
