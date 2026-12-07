import { init } from "@sentry/nextjs";
import { sentryOptions } from "./sentry-options";

/** The browser's Sentry, started by src/instrumentation-client.ts. Only `init`, so the rest is left out. */
export const startBrowserSentry = (dsn: string) => init(sentryOptions(dsn));
