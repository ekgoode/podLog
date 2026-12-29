import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { StatusResponse } from "../shared/status";
import { addGame, addRoster, seat } from "./helpers";

function get(path: string, init?: RequestInit) {
  return exports.default.fetch(new Request(`https://podlog.test${path}`, init));
}

describe("GET /api/status", () => {
  it("reports a connected database, the environment and empty tables", async () => {
    const res = await get("/api/status");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(res.headers.get("cache-control")).toBe("no-store");

    const body = (await res.json()) as StatusResponse;
    expect(body.database).toBe("connected");
    expect(body.environment).toBe("development");
    if (body.database !== "connected") return;
    expect(body.tables).toEqual({ users: 0, pods: 0, players: 0, decks: 0, games: 0, game_players: 0 });
    expect(body.signIn).toBe("development");
    expect(body.migrations.applied).toBeGreaterThanOrEqual(1);
    expect(body.migrations.latest).toMatch(/^\d{4}_.+\.sql$/);
  });

  it("counts rows in every table", async () => {
    const pod = await addRoster(3);
    const gameId = await addGame();
    for (const [i, p] of pod.entries()) await seat(gameId, p.playerId, p.deckId, i + 1);

    const body = (await (await get("/api/status")).json()) as StatusResponse;
    expect(body.database).toBe("connected");
    if (body.database !== "connected") return;
    expect(body.tables).toEqual({ users: 0, pods: 1, players: 3, decks: 3, games: 1, game_players: 3 });
  });

  it("returns 503 with the error when the database is unusable", async () => {
    await env.DB.exec("ALTER TABLE game_players RENAME TO game_players_hidden");
    let res: Response;
    try {
      res = await get("/api/status");
    } finally {
      await env.DB.exec("ALTER TABLE game_players_hidden RENAME TO game_players");
    }
    expect(res.status).toBe(503);
    const body = (await res.json()) as StatusResponse;
    expect(body.database).toBe("error");
    if (body.database !== "error") return;
    expect(body.error).toMatch(/game_players/);
  });

  it("rejects other methods", async () => {
    const res = await get("/api/status", { method: "POST" });
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe("GET, HEAD");
  });
});

describe("unknown API routes", () => {
  it("return a JSON 404", async () => {
    const res = await get("/api/nope");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not found" });
  });
});
