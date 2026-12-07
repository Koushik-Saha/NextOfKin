import { withSentryConfig } from "@sentry/nextjs/config";
import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";
import { securityHeaders } from "./src/lib/security/headers";

function config(phase: string): NextConfig {
  const dev = phase === PHASE_DEVELOPMENT_SERVER;
  return {
    poweredByHeader: false,
    // Step 23: HSTS, nosniff, Referrer-Policy and a CSP on every response. The CSP's outside
    // origins (S3, Sentry, Umami) come from the environment when the app is built.
    async headers() {
      return [{ source: "/:path*", headers: securityHeaders(process.env, dev) }];
    },
    // CLAUDE.md is this repo's only agent guide; stop `next dev` from generating AGENTS.md.
    agentRules: false,
    // page.dev.tsx and route.dev.ts files are routes under `next dev` only, so /dev/* never reaches a build.
    pageExtensions: dev ? ["dev.tsx", "dev.ts", "tsx", "ts"] : ["tsx", "ts"],
    experimental: {
      // In `next dev`, React's debug info comes over the live-reload socket, and a page waits for
      // it before it starts. Offline there is no socket, so the browser tests of the offline card
      // (Step 19) turn it off. Builds never have it.
      reactDebugChannel: process.env.NOK_E2E_OFFLINE !== "1",
    },
  };
}

// Step 20: source maps go to Sentry from a build only when SENTRY_AUTH_TOKEN is set (with
// SENTRY_ORG and SENTRY_PROJECT); then the browser's copies are deleted from the build. Sentry's
// own build telemetry is off.
const uploadMaps = Boolean(process.env.SENTRY_AUTH_TOKEN);

export default withSentryConfig(config, {
  authToken: process.env.SENTRY_AUTH_TOKEN,
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  telemetry: false,
  silent: !uploadMaps,
  sourcemaps: uploadMaps ? { deleteSourcemapsAfterUpload: true } : { disable: true },
  release: { create: uploadMaps, finalize: uploadMaps },
});
