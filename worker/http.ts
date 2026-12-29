import type { ApiError } from "../shared/types";

export function json(body: unknown, init: ResponseInit = {}): Response {
  return Response.json(body, {
    ...init,
    headers: { "cache-control": "no-store", ...init.headers },
  });
}

/** Thrown by handlers to send a JSON error response. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly field?: string,
  ) {
    super(message);
  }

  toResponse(): Response {
    const body: ApiError = { error: this.message };
    if (this.field) body.field = this.field;
    return json(body, { status: this.status });
  }
}

export const notFound = (what: string) => new HttpError(404, `${what} not found`);

export async function readJson(request: Request): Promise<Record<string, unknown>> {
  if (!request.headers.get("content-type")?.includes("application/json")) {
    throw new HttpError(415, "send JSON with content-type: application/json");
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new HttpError(400, "request body is not valid JSON");
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new HttpError(400, "request body must be a JSON object");
  }
  return body as Record<string, unknown>;
}

/** Parses a positive integer id from a URL segment. */
export function parseId(raw: string | undefined, what: string): number {
  const id = Number(raw);
  if (!raw || !/^\d+$/.test(raw) || !Number.isSafeInteger(id) || id <= 0) throw notFound(what);
  return id;
}

/** D1 reports constraint failures as error messages; this reads them. */
export function constraintKind(err: unknown): "unique" | "foreign_key" | "check" | null {
  const message = err instanceof Error ? err.message : String(err);
  if (message.includes("UNIQUE constraint failed")) return "unique";
  if (message.includes("FOREIGN KEY constraint failed")) return "foreign_key";
  if (message.includes("CHECK constraint failed")) return "check";
  return null;
}
