import * as Sentry from "@sentry/nextjs";
import { sentryOptions } from "@/lib/observability/sentry-options";

// Step 20: server errors, scrubbed (src/lib/observability/scrub.ts). Off without a DSN.
export function register() {
  Sentry.init(sentryOptions(process.env.SENTRY_DSN));
}

// Errors thrown while drawing a page. Route handlers report their own (src/lib/auth/http.ts).
export const onRequestError = Sentry.captureRequestError;
