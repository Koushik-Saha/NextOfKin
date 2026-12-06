import * as Sentry from "@sentry/nextjs";
import { sentryOptions } from "@/lib/observability/sentry-options";

// Step 20: browser errors, scrubbed (src/lib/observability/scrub.ts). Off without a DSN.
Sentry.init(sentryOptions(process.env.NEXT_PUBLIC_SENTRY_DSN));
