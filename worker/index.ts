import { TABLES, type Environment, type StatusResponse, type TableName } from "../shared/status";

function json(body: unknown, init: ResponseInit = {}): Response {
  return Response.json(body, {
    ...init,
    headers: { "cache-control": "no-store", ...init.headers },
  });
}

function environmentOf(env: Env): Environment {
  const value = env.ENVIRONMENT as string;
  return value === "production" || value === "preview" ? value : "development";
}

async function getStatus(env: Env): Promise<Response> {
  const environment = environmentOf(env);
  const checkedAt = new Date().toISOString();
  try {
    // Table names come from a fixed list, never from the request.
    const counts = TABLES.map((table) =>
      env.DB.prepare(`SELECT COUNT(*) AS count FROM ${table}`),
    );
    const migrations = env.DB.prepare(
      "SELECT COUNT(*) AS applied, MAX(name) AS latest FROM d1_migrations",
    );
    const results = await env.DB.batch<Record<string, unknown>>([...counts, migrations]);

    const tables = Object.fromEntries(
      TABLES.map((table, i) => [table, Number(results[i]?.results[0]?.count ?? 0)]),
    ) as Record<TableName, number>;
    const m = results[TABLES.length]?.results[0] ?? {};

    const body: StatusResponse = {
      database: "connected",
      environment,
      tables,
      migrations: {
        applied: Number(m.applied ?? 0),
        latest: (m.latest as string | null) ?? null,
      },
      checkedAt,
    };
    return json(body);
  } catch (err) {
    console.error("status check failed", err);
    const body: StatusResponse = {
      database: "error",
      environment,
      error: err instanceof Error ? err.message : String(err),
      checkedAt,
    };
    return json(body, { status: 503 });
  }
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);


    if (url.pathname === "/api/status") {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return json({ error: "method not allowed" }, { status: 405, headers: { allow: "GET, HEAD" } });
      }
      return getStatus(env);
    }

    // Only /api/* reaches the Worker (see run_worker_first in wrangler.jsonc);
    // everything else is the React app, served straight from static assets.
    return json({ error: "not found" }, { status: 404 });
  },
} satisfies ExportedHandler<Env>;
