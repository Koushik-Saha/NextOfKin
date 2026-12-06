import { guarded, readBody } from "@/lib/auth/http";
import { endSession, requireUser } from "@/lib/auth/session";
import { confirmSchema } from "@/lib/validation/confirm";
import { deleteAccount } from "@/server/deletion";

const headers = { "Cache-Control": "no-store" };

/**
 * Step 17: deletes the signed-in person's account, with {"confirm":"DELETE"}. Refused, in plain
 * words, while they are the only Admin of a live profile.
 */
export const DELETE = guarded(async (request: Request) => {
  const user = await requireUser();
  await readBody(request, confirmSchema);
  const { refused } = await deleteAccount(user);
  if (refused)
    return Response.json({ error: "last_admin", message: refused }, { status: 409, headers });
  await endSession();
  return new Response(null, { status: 204, headers });
});
