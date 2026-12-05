import { isTwilioSignatureValid } from "@/lib/twilio";
import { HttpError } from "./http";

/**
 * For Twilio's webhooks: the posted fields, once X-Twilio-Signature proves Twilio sent them.
 * Anything else is 403 before any work is done. The signed URL is the public one (APP_URL), since
 * behind the proxy the app does not see the address Twilio used.
 */
export async function requireTwilio(request: Request, pathname: string) {
  const appUrl = process.env.APP_URL;
  if (!appUrl) throw new Error("APP_URL is not set");
  const form = await request.formData().catch(() => null);
  const params: Record<string, string> = {};
  for (const [key, value] of form?.entries() ?? [])
    if (typeof value === "string") params[key] = value;
  const url = new URL(pathname, appUrl).toString();
  if (!form || !isTwilioSignatureValid(url, params, request.headers.get("x-twilio-signature")))
    throw new HttpError(403);
  return params;
}
