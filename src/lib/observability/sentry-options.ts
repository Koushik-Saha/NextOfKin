import { scrubBreadcrumb, scrubEvent } from "./scrub";

/**
 * Step 20: the settings every Sentry SDK here shares (browser, server, edge). Off without a DSN.
 * No performance tracing, no session replay, no personal data: errors only, scrubbed on the way out.
 */
export function sentryOptions(dsn: string | undefined) {
  return {
    dsn,
    enabled: Boolean(dsn),
    environment: process.env.NODE_ENV,
    // Never IP addresses, cookies or request bodies (the scrubber removes them again regardless).
    sendDefaultPii: false,
    maxBreadcrumbs: 30,
    beforeBreadcrumb: scrubBreadcrumb,
    beforeSend: scrubEvent,
    // Tracing is off; if a transaction is ever made, it does not leave. "static" keeps that
    // callback in force: the SDK's default ("stream") ignores it and adds a span uploader.
    traceLifecycle: "static" as const,
    beforeSendTransaction: () => null,
  };
}
