import { guarded } from "@/lib/auth/http";
import { requireUser } from "@/lib/auth/session";

export const GET = guarded(async () => {
  const { id, email, displayName } = await requireUser();
  return Response.json({ id, email, displayName }, { headers: { "Cache-Control": "no-store" } });
});
