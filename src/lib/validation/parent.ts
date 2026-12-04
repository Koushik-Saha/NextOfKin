import { z } from "zod";
import { phoneSchema } from "./phone";

// Field rules for the setup wizard. The S07 field spec was not available, so these limits and
// messages were written for it and approved by the owner (2026-12-01). The words are shown to the
// person filling in the form, next to the field.

const text = (max: number, message: string) =>
  z.string().trim().min(1, message).max(max, `Please keep this under ${max} characters.`);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Please keep this under ${max} characters.`)
    .transform((value) => value || null)
    .nullable()
    .optional();
const optionalPhone = z
  .string()
  .trim()
  .transform((value, context) => {
    if (!value) return null;
    const parsed = phoneSchema.safeParse(value);
    if (parsed.success) return parsed.data;
    context.addIssue({ code: "custom", message: PHONE_MESSAGE });
    return z.NEVER;
  })
  .nullable()
  .optional();
/** The Spec’s wording for a phone number that cannot be read (Step 7). */
export const PHONE_MESSAGE = "Enter a 10-digit phone number.";
const requiredPhone = (empty: string) =>
  z
    .string()
    .trim()
    .transform((value, context) => {
      const parsed = phoneSchema.safeParse(value);
      if (parsed.success) return parsed.data;
      context.addIssue({ code: "custom", message: value ? PHONE_MESSAGE : empty });
      return z.NEVER;
    });

export const BLOOD_TYPES = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"] as const;
export const GRACE_MINUTES = [60, 120, 240] as const;

const MAX_AGE_YEARS = 120;
/** Below this age the date is accepted, with a gentle question (the plausibility warning). */
export const DOB_WARN_UNDER_YEARS = 40;

export function ageOn(dateOfBirth: string, today: Date): number {
  const [year, month, day] = dateOfBirth.split("-").map(Number);
  const before =
    today.getUTCMonth() + 1 < month ||
    (today.getUTCMonth() + 1 === month && today.getUTCDate() < day);
  return today.getUTCFullYear() - year - (before ? 1 : 0);
}

/** A gentle question, never an error: the date is still saved. */
export function dobWarning(dateOfBirth: string, today = new Date()): string | null {
  return ageOn(dateOfBirth, today) < DOB_WARN_UNDER_YEARS
    ? `That makes them ${Math.max(0, ageOn(dateOfBirth, today))}. Is the year right?`
    : null;
}

const dateOfBirth = z
  .string()
  .trim()
  .min(1, "Please add their date of birth.")
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Please add their date of birth, like March 4, 1948.")
  .refine((value) => {
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
  }, "Please add their date of birth, like March 4, 1948.")
  .refine(
    (value) => new Date(`${value}T00:00:00Z`) <= new Date(),
    "That date is in the future. Please check it.",
  )
  .refine((value) => ageOn(value, new Date()) <= MAX_AGE_YEARS, "Please check the year.");

/** Step 1, and the profile part of PATCH /parents/:id. */
export const profileSchema = z.object({
  fullName: text(100, "Please add your parent’s full name."),
  dateOfBirth,
  primaryLanguage: text(40, "Please add the language your parent speaks best."),
  homeAddress: optionalText(200),
  bloodType: z.enum(BLOOD_TYPES).nullable().optional(),
  notes: optionalText(1000),
});

/** Step 2: the card facts that live on the parent row. */
export const medicalSchema = z.object({
  dnrStatus: z.enum(["yes", "no", "unknown"]),
  proxyName: optionalText(100),
  proxyPhone: optionalPhone,
  pharmacyName: optionalText(100),
  pharmacyPhone: optionalPhone,
  preferredHospital: optionalText(100),
});

/** Step 5: the parent's own phone and the daily check-in. */
export const checkinSchema = z.object({
  phone: optionalPhone,
  checkinTime: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Please choose a time, like 9:00 AM.")
    .nullable()
    .optional(),
  graceMinutes: z.union(
    GRACE_MINUTES.map((m) => z.literal(m)) as [
      z.ZodLiteral<60>,
      z.ZodLiteral<120>,
      z.ZodLiteral<240>,
    ],
  ),
});

/** Anything an Admin may change on the parent row. Every key is optional; only sent keys change. */
export const parentPatchSchema = profileSchema
  .partial()
  .extend(medicalSchema.partial().shape)
  .extend(checkinSchema.partial().shape)
  .extend({
    noRegularMeds: z.boolean().optional(),
    checklistDismissed: z.boolean().optional(),
    photoDocumentId: z.uuid().nullable().optional(),
  })
  .strict();

const id = z.uuid().optional();

export const conditionSchema = z.object({
  id,
  name: text(100, "Please name the condition, or remove this row."),
});

export const allergySchema = z.object({
  id,
  allergen: text(100, "Please name the allergy, or remove this row."),
  severity: z.enum(["mild", "moderate", "severe", "unknown"]).default("unknown"),
  reaction: optionalText(200),
});

/** A time of day on a 24-hour clock, as `<input type="time">` gives it: "08:00". */
export const TIME_OF_DAY = /^([01]\d|2[0-3]):[0-5]\d$/;
export const MAX_MED_TIMES = 6;

/** The S10 field spec (Step 8): the same rules for the wizard's Step 3 and the Medications screen. */
export const medicationSchema = z.object({
  name: text(100, "Enter the medication name — the name on the bottle works."),
  dose: text(50, "Please add the dose, like 10 mg."),
  schedule: text(100, "Please add when it’s taken, like Morning."),
  times: z
    .array(z.string().regex(TIME_OF_DAY, "Please choose a time, like 8:00 AM."))
    .max(MAX_MED_TIMES, `Please keep this to ${MAX_MED_TIMES} times or fewer.`)
    .transform((times) => [...new Set(times)].sort())
    .optional(),
  purpose: optionalText(100),
  doctorId: z.uuid().nullable().optional(),
  bottleDocumentId: z.uuid().nullable().optional(),
});

const medKey = (name: string) => name.trim().replace(/\s+/g, " ").toLocaleLowerCase();

/**
 * The medication already on the list (active or stopped) with this name, ignoring case and extra
 * spaces. It only ever drives a warning with Continue: two bottles of one medicine can be real.
 */
export function duplicateMedication<T extends { id: string; name: string }>(
  name: string,
  list: readonly T[],
  exceptId?: string,
): T | undefined {
  const key = medKey(name);
  return key ? list.find((med) => med.id !== exceptId && medKey(med.name) === key) : undefined;
}

/** PATCH /medications/:id: any of the fields, or `active` to stop or restart it. Never a delete. */
export const medicationPatchSchema = patchOf(medicationSchema.extend({ active: z.boolean() }));

export const emergencyContactSchema = z.object({
  id,
  name: text(100, "Please add their name, or remove this row."),
  relationship: text(50, "Please add how they know your parent, like Neighbor."),
  phone: requiredPhone("Please add their phone number."),
  email: z
    .string()
    .trim()
    .max(254)
    .transform((value) => value.toLowerCase() || null)
    .pipe(z.email("Please check this email address.").nullable())
    .nullable()
    .optional(),
  /** One switch in the wizard: texts, and email too when there is an address (owner decision). */
  notifyOnMiss: z.boolean(),
});

export const doctorSchema = z.object({
  id,
  name: text(100, "Please add the doctor’s name, or remove this row."),
  officePhone: requiredPhone("Please add the office phone number."),
  afterHoursPhone: optionalPhone,
  specialty: optionalText(60),
});

export const insuranceSchema = z.object({
  kind: z.enum(["medicare", "medicaid", "private", "other"]),
  planName: text(100, "Please add the insurance company or plan."),
  memberId: optionalText(50),
  groupNumber: optionalText(50),
  frontDocumentId: z.uuid().nullable().optional(),
  backDocumentId: z.uuid().nullable().optional(),
});

export const listOf = <T extends z.ZodType>(item: T, max = 30) => z.array(item).max(max);

/** One row of a list, without its id: the id comes from the address (POST, PATCH /:id). */
export const rowOf = <T extends z.ZodObject<{ id: z.ZodOptional<z.ZodUUID> }>>(schema: T) =>
  schema.omit({ id: true }).strict();

/**
 * PATCH /:id takes the same rules as the row, every key optional. Only the keys that were sent
 * change: a key left out never falls back to its default (allergy severity would otherwise reset).
 */
export function patchOf<T extends z.ZodObject>(schema: T) {
  const partial = schema.partial().strict();
  return z.unknown().transform((body, context) => {
    const parsed = partial.safeParse(body);
    if (!parsed.success) {
      for (const issue of parsed.error.issues)
        context.addIssue({ code: "custom", message: issue.message, path: issue.path });
      return z.NEVER;
    }
    const sent = new Set(Object.keys(body as object));
    return Object.fromEntries(
      Object.entries(parsed.data).filter(([key]) => sent.has(key)),
    ) as Partial<z.output<T>>;
  });
}

export const inviteSchema = z.object({
  name: text(60, "Please add their name, like Cousin Ana."),
  relationship: optionalText(50),
  role: z.enum(["admin", "viewer"]),
});

export const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic"] as const;
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

export const uploadSchema = z.object({
  kind: z.enum(["photo", "insurance"]),
  title: text(100, "Please name this document."),
  contentType: z.enum(PHOTO_TYPES, { message: "Please choose a photo (JPEG, PNG, WebP or HEIC)." }),
  sizeBytes: z.number().int().positive().max(MAX_PHOTO_BYTES, "Please choose a photo under 10 MB."),
});

/** Field messages, keyed the way the form names its fields (rows as "contacts.0.phone"). */
export function fieldErrors(error: z.ZodError): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.join(".");
    fields[key] ??= issue.message;
  }
  return fields;
}
