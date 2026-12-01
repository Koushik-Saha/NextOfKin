import { z } from "zod";

/** One spelling per person: "Sarah@Example.com " and "sarah@example.com" are the same account. */
export const emailSchema = z.string().trim().toLowerCase().pipe(z.email().max(254));
