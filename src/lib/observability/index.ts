import * as Sentry from "@sentry/nextjs";

// Step 20: the one door to Sentry on the server. Ids only: which route, which parent, which user.

/** A route handler's unexpected error, tagged with the route (e.g. /api/v1/parents/[id]) and parent. */
export function reportRouteError(
  error: unknown,
  where: { route: string; parentId: string | null },
) {
  Sentry.withScope((scope) => {
    scope.setTag("route", where.route);
    if (where.parentId) scope.setTag("parentId", where.parentId);
    Sentry.captureException(error);
  });
}

/** Who was signed in, as the internal id. Never the email. */
export function setErrorUser(userId: string) {
  Sentry.setUser({ id: userId });
}
