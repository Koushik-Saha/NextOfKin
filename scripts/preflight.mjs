// Step 23: checks a deployed NextOfKin from the outside. Read-only except for one sign-in email.
//
//   node scripts/preflight.mjs https://staging.example.com [--email you@example.com]
//
// Checks: /api/health is ok; a sign-in link request is accepted (202); a made-up share link gets
// the dead-link page with a 404; and the security headers are on the responses. The sign-in email
// goes to --email (default preflight@example.com, which nobody reads). Exits 1 if anything fails.
import { randomBytes } from "node:crypto";

const args = process.argv.slice(2);
const base = args.find((arg) => !arg.startsWith("--"));
const emailAt = args.indexOf("--email");
const email = emailAt >= 0 ? args[emailAt + 1] : "preflight@example.com";
if (!base || !/^https?:\/\//.test(base)) {
  console.error("Usage: node scripts/preflight.mjs <https://your-app> [--email you@example.com]");
  process.exit(2);
}
const url = (path) => new URL(path, base).toString();

const results = [];
async function check(name, run) {
  try {
    const problem = await run();
    results.push({ name, ok: !problem, problem });
  } catch (error) {
    results.push({ name, ok: false, problem: error instanceof Error ? error.message : "failed" });
  }
}

/** Missing or wrong security headers on a response, as a sentence, or null when all is well. */
function headerProblems(response) {
  const get = (name) => response.headers.get(name) ?? "";
  const problems = [];
  if (!/max-age=\d{7,}/.test(get("strict-transport-security"))) problems.push("HSTS");
  if (get("x-content-type-options") !== "nosniff") problems.push("X-Content-Type-Options");
  if (!get("referrer-policy")) problems.push("Referrer-Policy");
  const csp = get("content-security-policy");
  for (const directive of [
    "default-src 'self'",
    "script-src",
    "object-src 'none'",
    "frame-ancestors",
  ]) {
    if (!csp.includes(directive)) problems.push(`CSP ${directive}`);
  }
  if (/script-src[^;]*'unsafe-eval'/.test(csp)) problems.push("CSP allows eval (a dev build?)");
  return problems.length ? `missing or wrong: ${problems.join(", ")}` : null;
}

await check("GET /api/health answers 200 {ok:true}", async () => {
  const response = await fetch(url("/api/health"));
  const body = await response.json().catch(() => null);
  return response.status === 200 && body?.ok === true
    ? null
    : `got ${response.status} ${JSON.stringify(body)}`;
});

await check("POST /api/v1/auth/magic-link answers 202", async () => {
  const response = await fetch(url("/api/v1/auth/magic-link"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email }),
  });
  return response.status === 202 ? null : `got ${response.status}`;
});

await check("a made-up share link gets the dead-link page with 404", async () => {
  const response = await fetch(url(`/share/${randomBytes(32).toString("base64url")}`));
  const html = await response.text();
  if (response.status !== 404) return `got ${response.status}`;
  return html.includes("This link is no longer active") ? null : "404, but not the dead-link page";
});

await check("security headers on the home page", async () => headerProblems(await fetch(url("/"))));
await check("security headers on an API answer", async () =>
  headerProblems(await fetch(url("/api/health"))),
);

for (const { name, ok, problem } of results) {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${problem}`}`);
}
const failed = results.filter((r) => !r.ok).length;
console.log(failed ? `\n${failed} check(s) failed.` : `\nAll ${results.length} checks passed.`);
process.exitCode = failed ? 1 : 0;
