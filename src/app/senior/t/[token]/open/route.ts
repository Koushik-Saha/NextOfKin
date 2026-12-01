import { openSeniorLink } from "@/server/senior";

const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };

export async function GET(_request: Request, { params }: RouteContext<"/senior/t/[token]/open">) {
  const { token } = await params;
  const opened = await openSeniorLink(token);
  const location = opened ? "/senior/checkin" : `/senior/t/${encodeURIComponent(token)}`;
  return new Response(null, { status: 303, headers: { ...headers, Location: location } });
}

/** Link previews in messaging apps send HEAD. They must not open a session. */
export function HEAD() {
  return new Response(null, { status: 204, headers });
}
