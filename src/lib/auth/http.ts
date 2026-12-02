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

/** Wraps a route handler so a guard's 401 or 403, or a FieldProblem, becomes the response. */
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
      if (!(error instanceof HttpError)) throw error;
      return Response.json({ error: error.message }, { status: error.status, headers: noStore });
    }
  };
}

/** The last hop is the one our own host added; earlier entries can be written by the caller. */
export function clientIp(request: Request): string | null {
  return request.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() || null;
}
