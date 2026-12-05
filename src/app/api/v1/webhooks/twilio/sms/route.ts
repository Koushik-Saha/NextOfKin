import { guarded } from "@/lib/auth/http";
import { requireTwilio } from "@/lib/auth/twilio-webhook";
import { twimlReply } from "@/lib/twilio";
import { handleSmsReply } from "@/server/sms-reply";

const PATH = "/api/v1/webhooks/twilio/sms";

/**
 * Twilio posts every text sent to our number here. The signature is checked before anything else
 * (Spec §5): an unsigned or forged call is 403 and changes nothing. The reply rides back in the
 * answer itself.
 */
export const POST = guarded(async (request: Request) => {
  const params = await requireTwilio(request, PATH);
  return twimlReply(await handleSmsReply(params.From ?? "", params.Body ?? ""));
});
