import { unstable_rethrow } from "next/navigation";
import { errorKind, log } from "@/lib/log";
import { reportRouteError } from "@/lib/observability";

/** Thrown by the guards. Never carries details that could reveal what exists. */
export class HttpError extends Error {
  constructor(readonly status: 401 | 403) {
    super(status === 401 ? "unauthenticated" : "forbidden");
  }
}

/** A rule the person can fix, with the field it belongs to. Answered as 422 with the messages. */
export class FieldProblem extends Error {
  constructor(readonly fields: Record<string, string>) {
    super("invalid");
  }
}

const noStore = { "Cache-Control": "no-store" };

/**
 * The request body, checked against a schema. Throws FieldProblem with a message per field, so the
 * form can show each one next to its own field.
 */
export async function readBody<T extends import("zod").ZodType>(
  request: Request,
  schema: T,
): Promise<import("zod").output<T>> {
  const body = await request.json().catch(() => undefined);
  const parsed = schema.safeParse(body);
  if (parsed.success) return parsed.data;
  const fields: Record<string, string> = {};
  for (const issue of parsed.error.issues) fields[issue.path.join(".") || "_"] ??= issue.message;
  throw new FieldProblem(fields);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Where a failed request was going, as ids only: the route with each parameter put back as its
 * name (/api/v1/parents/[id]/medications/[medicationId]), and the parent's id when there is one.
 * A token in the address becomes "[token]", so a secret never reaches a report.
 */
export async function routeOf(
  args: unknown[],
): Promise<{ route: string; parentId: string | null }> {
  const request = args[0] instanceof Request ? args[0] : null;
  const context = args[1] as { params?: Promise<Record<string, string | string[]>> } | undefined;
  const params = (await context?.params?.catch(() => undefined)) ?? {};
  const names = new Map<string, string>();
  for (const [name, value] of Object.entries(params))
    for (const one of [value].flat()) names.set(one, name);
  const path = request ? new URL(request.url).pathname : "unknown";
  const route = path
    .split("/")
    .map((segment) => {
      const name = names.get(decodeURIComponent(segment));
      return name ? `[${name}]` : segment;
    })
    .join("/");
  const id = params.id;
  const parentId =
    route.includes("/parents/[id]") && typeof id === "string" && UUID.test(id) ? id : null;
  return { route, parentId };
}

/**
 * Wraps a route handler so a guard's 401 or 403, or a FieldProblem, becomes the response. Anything
 * else is a 500, reported to Sentry and logged with the route and parent id, never with content.
 */
export function guarded<Args extends unknown[]>(handler: (...args: Args) => Promise<Response>) {
  return async (...args: Args): Promise<Response> => {
    try {
      return await handler(...args);
    } catch (error) {
      if (error instanceof FieldProblem) {
        return Response.json(
          { error: "invalid", fields: error.fields },
          { status: 422, headers: noStore },
        );
      }
      if (error instanceof HttpError) {
        return Response.json({ error: error.message }, { status: error.status, headers: noStore });
      }
      // Next's own redirect() and notFound() are answers, not failures.
      unstable_rethrow(error);
      const where = await routeOf(args);
      reportRouteError(error, where);
      log.error("request_failed", { ...where, error: errorKind(error) });
      return Response.json({ error: "server" }, { status: 500, headers: noStore });
    }
  };
}

/** The last hop is the one our own host added; earlier entries can be written by the caller. */
export function clientIp(request: Request): string | null {
  return request.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() || null;
}
