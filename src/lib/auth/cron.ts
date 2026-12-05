import { safeEqual } from "./crypto";
import { HttpError } from "./http";

/**
 * Internal jobs (Spec §4): the caller must send the X-Cron-Secret header with CRON_SECRET. With no
 * secret configured the job refuses to run at all, loudly, rather than run for anyone.
 */
export async function requireCron(request: Request): Promise<void> {
  const secret = process.env.CRON_SECRET ?? "";
  if (secret.length < 32 || secret.startsWith("replace-"))
    throw new Error("CRON_SECRET must be set to a random value of at least 32 characters");
  if (!safeEqual(request.headers.get("x-cron-secret") ?? "", secret)) throw new HttpError(401);
}
