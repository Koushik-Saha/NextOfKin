import { openShareLink } from "@/server/share-links";

const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };

/**
 * PUBLIC (Spec §4): the card through a share link, with no account and no session. Unknown,
 * revoked and expired links get the same 404, so the answer never says which. Every open is in
 * the audit log before the card is sent. The token opens this card only; it is never a session.
 */
export async function GET(_request: Request, { params }: RouteContext<"/api/v1/share/[token]">) {
  const { token } = await params;
  const opened = await openShareLink(token);
  if (!opened) return Response.json({ error: "not_found" }, { status: 404, headers });
  return Response.json({ card: opened.card, expiresAt: opened.expiresAt }, { headers });
}
