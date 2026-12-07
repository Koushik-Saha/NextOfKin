// Step 23: the security headers on every response (next.config.ts). The CSP lists only what the
// app really loads: itself, the S3 bucket (photos, document previews, direct uploads), Sentry's
// ingest host and Umami. Next's own bootstrap scripts are inline, hence 'unsafe-inline' for
// scripts; there is no eval outside `next dev`.

type Env = Record<string, string | undefined>;

/** The origin of a URL, or null if the value is empty or not a URL. */
function originOf(value: string | undefined): string | null {
  if (!value) return null;
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

/** The origins the browser talks to besides this app, from the same variables the app uses. */
export function outsideOrigins(env: Env) {
  const s3 =
    env.S3_BUCKET && env.S3_REGION
      ? `https://${env.S3_BUCKET}.s3.${env.S3_REGION}.amazonaws.com`
      : null;
  return {
    s3,
    sentry: originOf(env.NEXT_PUBLIC_SENTRY_DSN),
    umami: originOf(env.UMAMI_SCRIPT_URL),
  };
}

export function contentSecurityPolicy(env: Env, dev: boolean): string {
  const { s3, sentry, umami } = outsideOrigins(env);
  const list = (...items: (string | null | false)[]) => items.filter(Boolean).join(" ");
  const directives: Record<string, string> = {
    "default-src": "'self'",
    // `next dev` runs its refresh code through eval; builds never do.
    "script-src": list("'self'", "'unsafe-inline'", dev && "'unsafe-eval'", umami),
    "style-src": "'self' 'unsafe-inline'",
    "img-src": list("'self'", "data:", "blob:", s3),
    "font-src": "'self' data:",
    // Uploads go straight to S3; errors to Sentry; page views to Umami; `next dev` reloads by socket.
    "connect-src": list("'self'", s3, sentry, umami, dev && "ws:"),
    // A document is previewed in a frame from its signed S3 address.
    "frame-src": list("'self'", s3),
    "worker-src": "'self'",
    "manifest-src": "'self'",
    "object-src": "'none'",
    "base-uri": "'self'",
    "form-action": "'self'",
    // Only this app may frame its pages (local runs preview documents from their own address).
    "frame-ancestors": "'self'",
  };
  return Object.entries(directives)
    .map(([name, value]) => `${name} ${value}`)
    .join("; ");
}

export function securityHeaders(env: Env, dev: boolean): { key: string; value: string }[] {
  return [
    { key: "Content-Security-Policy", value: contentSecurityPolicy(env, dev) },
    // Two years. Browsers ignore it over plain http, so local runs are unaffected.
    { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
    { key: "X-Content-Type-Options", value: "nosniff" },
    // Never send a page's address (it may hold a share or senior token) to another site.
    { key: "Referrer-Policy", value: "no-referrer" },
    { key: "X-Frame-Options", value: "SAMEORIGIN" },
    { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=()" },
  ];
}
