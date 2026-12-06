import { guarded } from "@/lib/auth/http";
import { requireMembership } from "@/lib/auth/session";

// Development and tests only (route.dev.ts is not part of production builds). Step 20: a parent
// route that fails on purpose, the way a library error would, with the request's medical details
// in its message. The browser tests check that what reaches Sentry has the ids and none of that.

type Context = { params: Promise<{ id: string }> };

export const POST = guarded(async (request: Request, { params }: Context) => {
  const { id } = await params;
  await requireMembership(id, "viewer");
  const body = (await request.json()) as Record<string, string>;
  throw new Error(`Could not save "${body.medication}" for ${body.email}`);
});
