import { z } from "zod";

/**
 * A typed confirmation (Step 17): the body must be exactly {"confirm":"DELETE"}. Anything else,
 * including "delete", extra fields or no body, is refused with the same plain words.
 */
export const CONFIRM_MESSAGE = "Type DELETE to confirm.";
export const confirmSchema = z.custom<{ confirm: "DELETE" }>(
  (body) =>
    typeof body === "object" &&
    body !== null &&
    !Array.isArray(body) &&
    Object.keys(body).length === 1 &&
    (body as { confirm?: unknown }).confirm === "DELETE",
  { message: CONFIRM_MESSAGE, path: ["confirm"] },
);
