import { NextResponse, type NextRequest } from "next/server";
import { shareLinkAlive } from "@/server/share-links";

/**
 * S05 (Step 15): a share link that no longer works gets the dead-link page with a 404, decided
 * before the page renders. (Calling notFound() inside the page sends a 404 whose message only
 * JavaScript reveals; a hospital phone may have none.) Unknown, revoked and expired look the same.
 */
export async function proxy(request: NextRequest) {
  const token = request.nextUrl.pathname.split("/")[2] ?? "";
  if (await shareLinkAlive(token)) return NextResponse.next();
  return NextResponse.rewrite(new URL("/share-ended", request.url), { status: 404 });
}

export const config = { matcher: "/share/:token" };
