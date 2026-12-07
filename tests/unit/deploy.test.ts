import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { contentSecurityPolicy, securityHeaders } from "@/lib/security/headers";

// Step 23: the security headers, and `npm run db:migrate` as the deploy runs it.

const run = promisify(execFile);
const directive = (csp: string, name: string) =>
  csp
    .split("; ")
    .find((d) => d.startsWith(`${name} `))
    ?.slice(name.length + 1)
    .split(" ") ?? [];

const PROD = {
  S3_BUCKET: "nok-docs",
  S3_REGION: "us-west-2",
  NEXT_PUBLIC_SENTRY_DSN: "https://abc123@o42.ingest.us.sentry.io/7",
  UMAMI_SCRIPT_URL: "https://stats.example.com/script.js",
};

describe("security headers", () => {
  it("has HSTS, nosniff, no-referrer, same-origin framing and a CSP", () => {
    const headers = Object.fromEntries(securityHeaders(PROD, false).map((h) => [h.key, h.value]));
    expect(headers).toMatchObject({
      "Strict-Transport-Security": "max-age=63072000; includeSubDomains",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "X-Frame-Options": "SAMEORIGIN",
    });
    expect(headers["Content-Security-Policy"]).toContain("default-src 'self'");
  });

  it("lets in exactly the bucket, Sentry and Umami, and nothing else from outside", () => {
    const csp = contentSecurityPolicy(PROD, false);
    const bucket = "https://nok-docs.s3.us-west-2.amazonaws.com";
    expect(directive(csp, "script-src")).toEqual([
      "'self'",
      "'unsafe-inline'",
      "https://stats.example.com",
    ]);
    expect(directive(csp, "connect-src")).toEqual([
      "'self'",
      bucket,
      "https://o42.ingest.us.sentry.io",
      "https://stats.example.com",
    ]);
    expect(directive(csp, "img-src")).toEqual(["'self'", "data:", "blob:", bucket]);
    expect(directive(csp, "frame-src")).toEqual(["'self'", bucket]);
    expect(directive(csp, "object-src")).toEqual(["'none'"]);
    expect(directive(csp, "frame-ancestors")).toEqual(["'self'"]);
    // No wildcard anywhere.
    expect(csp).not.toMatch(/(^|\s)(\*|https:|http:)(\s|;|$)/);
  });

  it("allows eval and the reload socket under `next dev` only", () => {
    expect(directive(contentSecurityPolicy({}, true), "script-src")).toContain("'unsafe-eval'");
    expect(directive(contentSecurityPolicy({}, true), "connect-src")).toContain("ws:");
    expect(contentSecurityPolicy(PROD, false)).not.toContain("unsafe-eval");
    expect(contentSecurityPolicy(PROD, false)).not.toContain("ws:");
  });

  it("leaves out an origin that is not configured, or not a URL", () => {
    const csp = contentSecurityPolicy({ UMAMI_SCRIPT_URL: "not a url", S3_BUCKET: "b" }, false);
    expect(directive(csp, "script-src")).toEqual(["'self'", "'unsafe-inline'"]);
    expect(directive(csp, "connect-src")).toEqual(["'self'"]);
  });
});

describe("npm run db:migrate", () => {
  const script = JSON.parse(readFileSync("package.json", "utf8")).scripts["db:migrate"] as string;
  const migrate = (env: Record<string, string | undefined>) =>
    run(
      process.execPath,
      ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "scripts/migrate.mjs"],
      {
        env: { PATH: process.env.PATH, NODE_ENV: "test", ...env },
      },
    );

  it("runs the migration script with plain node (no dev tools in the image)", () => {
    expect(script).toMatch(/^node .*scripts\/migrate\.mjs$/);
  });

  it("is a no-op on a database that is already up to date (same journal as drizzle-kit)", async () => {
    const { stdout } = await migrate({ DATABASE_URL: process.env.DATABASE_URL });
    expect(stdout).toContain("Migrations applied.");
  });

  it("refuses a database on another computer without ALLOW_REMOTE_DB=1, and fails the deploy", async () => {
    const failed = await migrate({ DATABASE_URL: "postgres://u:p@db.example.com:5432/nok" }).catch(
      (error: { code: number; stderr: string }) => error,
    );
    expect(failed).toMatchObject({ code: 1 });
    expect((failed as { stderr: string }).stderr).toContain("Refusing to run");
  });

  it("exits non-zero when the database cannot be reached", async () => {
    const failed = await migrate({
      DATABASE_URL: "postgres://u:p@127.0.0.1:1/nok",
    }).catch((error: { code: number; stderr: string }) => error);
    expect(failed).toMatchObject({ code: 1 });
    expect((failed as { stderr: string }).stderr).toContain("Migrations failed:");
  });
});
