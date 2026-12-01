export const HOME = "/dashboard";

/**
 * Where to go after sign-in. Anything that is not plainly a page of this site becomes the dashboard,
 * so a crafted link can never send someone who just signed in to another website.
 */
export function safeNextPath(next: unknown): string {
  if (typeof next !== "string" || next.length > 512) return HOME;
  // Backslashes and control characters are normalized by browsers in ways that can change the host.
  if (!/^\/(?!\/)/.test(next) || /[\\\u0000-\u001f\u007f]/.test(next)) return HOME;
  const base = "http://internal.invalid";
  let url: URL;
  try {
    url = new URL(next, base);
  } catch {
    return HOME;
  }
  if (url.origin !== base || url.pathname.startsWith("//")) return HOME;
  if (/^\/(api|login)(\/|$)/.test(url.pathname)) return HOME;
  return url.pathname + url.search;
}
