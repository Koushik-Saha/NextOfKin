import { guarded, HttpError } from "@/lib/auth/http";
import { requireTwilio } from "@/lib/auth/twilio-webhook";
import { lastFour, log } from "@/lib/log";
import { twimlReply } from "@/lib/twilio";
import { handleSmsReply } from "@/server/sms-reply";

const PATH = "/api/v1/webhooks/twilio/sms";

/**
 * Twilio posts every text sent to our number here. The signature is checked before anything else
 * (Spec §5): an unsigned or forged call is 403 and changes nothing. The reply rides back in the
 * answer itself. Step 20: one log line per text, with the sender's last four digits, what
 * happened and the parent id. Never the text itself.
 */
export const POST = guarded(async (request: Request) => {
  const started = Date.now();
  const params = await requireTwilio(request, PATH).catch((error: unknown) => {
    if (error instanceof HttpError) log.warn("twilio_sms_rejected", { status: error.status });
    throw error;
  });
  const { reply, outcome, parentId } = await handleSmsReply(params.From ?? "", params.Body ?? "");
  log.info("twilio_sms", {
    from_last4: lastFour(params.From ?? ""),
    outcome,
    parentId,
    ms: Date.now() - started,
  });
  return twimlReply(reply);
});
