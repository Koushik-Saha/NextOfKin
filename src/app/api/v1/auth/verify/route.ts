import { safeNextPath } from "@/lib/auth/next-path";
import { signInWithToken } from "@/server/auth";

// no-referrer: the address of this page contains the token.
const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const token = searchParams.get("token");
  const signedIn = token ? await signInWithToken(token) : false;
  const location = signedIn ? safeNextPath(searchParams.get("next")) : "/login?error=expired";
  return new Response(null, { status: 303, headers: { ...headers, Location: location } });
}

/** Next would otherwise run GET for HEAD, letting a mail scanner's link check use up the token. */
export function HEAD() {
  return new Response(null, { status: 204, headers });
}
