import { env, exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type { ApiError, Deck, Player } from "../shared/types";
import { addGame, seat } from "./helpers";

// These tests run as the owner of a fresh pod; /players and /decks are that pod's.
let podId: number;

beforeEach(async () => {
  const res = await exports.default.fetch(
    new Request("https://podlog.test/api/pods", {
      method: "POST",
      headers: { "content-type": "application/json", "x-podlog-dev-user": "owner@example.com" },
      body: JSON.stringify({ name: "Test pod" }),
    }),
  );
  const { pod } = (await res.json()) as { pod: { id: number } };
  podId = pod.id;
});

function api(path: string, init: RequestInit & { json?: unknown } = {}) {
  const { json, ...rest } = init;
  const headers = new Headers(rest.headers);
  if (!headers.has("x-podlog-dev-user")) headers.set("x-podlog-dev-user", "owner@example.com");
  if (json !== undefined) headers.set("content-type", "application/json");
  if (path.startsWith("/players") || path.startsWith("/decks")) path = `/pods/${podId}${path}`;
  return exports.default.fetch(
    new Request(`https://podlog.test/api${path}`, {
      ...rest,
      headers,
      body: json === undefined ? rest.body : JSON.stringify(json),
    }),
  );
}

async function createPlayer(name: string): Promise<Player> {
  const res = await api("/players", { method: "POST", json: { name } });
  expect(res.status).toBe(201);
  return ((await res.json()) as { player: Player }).player;
}

async function createDeck(input: Record<string, unknown>): Promise<Deck> {
  const res = await api("/decks", { method: "POST", json: input });
  expect(res.status, JSON.stringify(await res.clone().json())).toBe(201);
  return ((await res.json()) as { deck: Deck }).deck;
}

async function error(res: Response): Promise<ApiError> {
  return (await res.json()) as ApiError;
}

describe("players API", () => {
  it("creates, lists, renames and shows players", async () => {
    const alex = await createPlayer("  Alex  ");
    expect(alex).toEqual({ id: expect.any(Number), name: "Alex", deckCount: 0, deletable: true, userId: null, linkedName: null });
    await createPlayer("bea");

    const list = (await (await api("/players")).json()) as { players: Player[] };
    expect(list.players.map((p) => p.name)).toEqual(["Alex", "bea", "Owner"]);

    const renamed = await api(`/players/${alex.id}`, { method: "PUT", json: { name: "Alexis" } });
    expect(renamed.status).toBe(200);
    expect(((await renamed.json()) as { player: Player }).player.name).toBe("Alexis");

    const shown = (await (await api(`/players/${alex.id}`)).json()) as { player: Player };
    expect(shown.player.name).toBe("Alexis");
  });

  it("rejects blank, long and duplicate names", async () => {
    const blank = await api("/players", { method: "POST", json: { name: "  " } });
    expect(blank.status).toBe(400);
    expect(await error(blank)).toEqual({ error: "Name is required", field: "name" });

    const long = await api("/players", { method: "POST", json: { name: "x".repeat(41) } });
    expect(long.status).toBe(400);

    await createPlayer("Alex");
    const dupe = await api("/players", { method: "POST", json: { name: "ALEX" } });
    expect(dupe.status).toBe(409);
    expect(await error(dupe)).toEqual({ error: "There's already a player called ALEX", field: "name" });

    const sam = await createPlayer("Sam");
    const renameDupe = await api(`/players/${sam.id}`, { method: "PUT", json: { name: "alex" } });
    expect(renameDupe.status).toBe(409);
  });

  it("needs a JSON body", async () => {
    const res = await api("/players", { method: "POST", body: "name=Alex", headers: { "content-type": "application/x-www-form-urlencoded" } });
    expect(res.status).toBe(415);
    const bad = await api("/players", { method: "POST", body: "{nope", headers: { "content-type": "application/json" } });
    expect(bad.status).toBe(400);
  });

  it("returns 404 for unknown players", async () => {
    expect((await api("/players/999")).status).toBe(404);
    expect((await api("/players/abc")).status).toBe(404);
    expect((await api("/players/999", { method: "PUT", json: { name: "X" } })).status).toBe(404);
    expect((await api("/players/999", { method: "DELETE" })).status).toBe(404);
  });

  it("deletes a player with no decks or games", async () => {
    const alex = await createPlayer("Alex");
    expect((await api(`/players/${alex.id}`, { method: "DELETE" })).status).toBe(204);
    expect((await api(`/players/${alex.id}`)).status).toBe(404);
  });

  it("deletes a player's decks with them only when asked, and never played ones", async () => {
    const alex = await createPlayer("Alex");
    await createDeck({ playerId: alex.id, name: "Elves", commander: "Lathril, Blade of the Elves" });
    await createDeck({ playerId: alex.id, name: "Zombies", commander: "Wilhelt, the Rotcleaver" });
    const unasked = await api(`/players/${alex.id}`, { method: "DELETE" });
    expect(unasked.status).toBe(409);
    expect((await error(unasked)).error).toBe("Alex has decks. Delete them too, or keep Alex.");
    expect((await api(`/players/${alex.id}`)).status).toBe(200);

    expect((await api(`/players/${alex.id}?withDecks=1`, { method: "DELETE" })).status).toBe(204);
    expect((await api(`/players/${alex.id}`)).status).toBe(404);
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM decks").first("n")).toBe(0);

    // Sam's deck was borrowed by Bea in a game, so Sam stays, and so does the deck.
    const sam = await createPlayer("Sam");
    const goblins = await createDeck({ playerId: sam.id, name: "Goblins", commander: "Lathril, Blade of the Elves" });
    const bea = await createPlayer("Bea");
    const gameId = await addGame("2026-12-16", podId);
    await seat(gameId, bea.id, goblins.id, 1);
    const borrowed = await api(`/players/${sam.id}?withDecks=1`, { method: "DELETE" });
    expect(borrowed.status).toBe(409);
    expect((await error(borrowed)).error).toBe("Sam's deck Goblins has been played in games, so Sam can't be deleted");

    const players = (await (await api("/players")).json()) as { players: Player[] };
    expect(Object.fromEntries(players.players.map((p) => [p.name, p.deletable]))).toEqual({ Bea: false, Owner: true, Sam: false });
    const played = await api(`/players/${bea.id}`, { method: "DELETE" });
    expect(played.status).toBe(409);
    expect((await error(played)).error).toMatch(/played in games/);
  });

  it("answers 405 with the allowed methods", async () => {
    const res = await api("/players", { method: "DELETE" });
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe("GET, HEAD, POST");
  });
});

describe("decks API", () => {
  it("creates a manual deck and counts it on the owner", async () => {
    const alex = await createPlayer("Alex");
    const deck = await createDeck({ playerId: alex.id, name: "Elves", commander: "Lathril, Blade of the Elves" });
    expect(deck).toEqual({
      id: expect.any(Number),
      playerId: alex.id,
      ownerName: "Alex",
      name: "Elves",
      commander: "Lathril, Blade of the Elves",
      partnerCommander: null,
      source: "manual",
      url: null,
      colorIdentity: "BG",
      commanderStatus: "ok",
      bracket: null,
      ownerUserId: null,
    });
    const player = (await (await api(`/players/${alex.id}`)).json()) as { player: Player };
    expect(player.player.deckCount).toBe(1);
  });

  it("works out the source from the link", async () => {
    const alex = await createPlayer("Alex");
    const mox = await createDeck({
      playerId: alex.id,
      name: "Partners",
      commander: "Thrasios, Triton Hero",
      partnerCommander: "Tymna the Weaver",
      url: "https://www.moxfield.com/decks/abc123",
    });
    expect(mox).toMatchObject({ source: "moxfield", partnerCommander: "Tymna the Weaver" });

    const arch = await createDeck({ playerId: alex.id, name: "Dragons", commander: "The Ur-Dragon", url: "https://archidekt.com/decks/42" });
    expect(arch.source).toBe("archidekt");

    const other = await createDeck({ playerId: alex.id, name: "Other", commander: "Kenrith", url: "https://example.com/list" });
    expect(other.source).toBe("manual");
  });

  it("checks the link matches the chosen source", async () => {
    const alex = await createPlayer("Alex");
    const missing = await api("/decks", { method: "POST", json: { playerId: alex.id, name: "D", commander: "C", source: "archidekt" } });
    expect(missing.status).toBe(400);
    expect(await error(missing)).toEqual({ error: "Add the Archidekt link", field: "url" });

    const wrong = await api("/decks", {
      method: "POST",
      json: { playerId: alex.id, name: "D", commander: "C", source: "moxfield", url: "https://archidekt.com/decks/1" },
    });
    expect(await error(wrong)).toEqual({ error: "That isn't a Moxfield link", field: "url" });

    const notUrl = await api("/decks", { method: "POST", json: { playerId: alex.id, name: "D", commander: "C", url: "moxfield deck" } });
    expect((await error(notUrl)).field).toBe("url");

    const js = await api("/decks", { method: "POST", json: { playerId: alex.id, name: "D", commander: "C", url: "javascript:alert(1)" } });
    expect(js.status).toBe(400);

    const badSource = await api("/decks", { method: "POST", json: { playerId: alex.id, name: "D", commander: "C", source: "tappedout" } });
    expect((await error(badSource)).field).toBe("source");
  });

  it("requires an owner who exists, a name and a commander", async () => {
    const noOwner = await api("/decks", { method: "POST", json: { name: "D", commander: "C" } });
    expect((await error(noOwner)).field).toBe("playerId");

    const ghost = await api("/decks", { method: "POST", json: { playerId: 999, name: "D", commander: "C" } });
    expect(ghost.status).toBe(400);
    expect(await error(ghost)).toEqual({ error: "That player doesn't exist", field: "playerId" });

    const alex = await createPlayer("Alex");
    expect((await error(await api("/decks", { method: "POST", json: { playerId: alex.id, commander: "C" } }))).field).toBe("name");
    expect((await error(await api("/decks", { method: "POST", json: { playerId: alex.id, name: "D" } }))).field).toBe("commander");
  });

  it("rejects a second deck with the same name for one owner", async () => {
    const alex = await createPlayer("Alex");
    const bea = await createPlayer("Bea");
    await createDeck({ playerId: alex.id, name: "Elves", commander: "Lathril" });
    await createDeck({ playerId: bea.id, name: "Elves", commander: "Marwyn" });
    const dupe = await api("/decks", { method: "POST", json: { playerId: alex.id, name: "Elves", commander: "Ezuri" } });
    expect(dupe.status).toBe(409);
    expect(await error(dupe)).toEqual({ error: "Alex already has a deck called Elves", field: "name" });
  });

  it("lists all decks, or one player's", async () => {
    const alex = await createPlayer("Alex");
    const bea = await createPlayer("Bea");
    await createDeck({ playerId: bea.id, name: "Zombies", commander: "Wilhelt" });
    await createDeck({ playerId: alex.id, name: "Elves", commander: "Lathril" });
    await createDeck({ playerId: alex.id, name: "Artifacts", commander: "Urza" });

    const all = (await (await api("/decks")).json()) as { decks: Deck[] };
    expect(all.decks.map((d) => `${d.ownerName}/${d.name}`)).toEqual(["Alex/Artifacts", "Alex/Elves", "Bea/Zombies"]);

    const mine = (await (await api(`/decks?playerId=${bea.id}`)).json()) as { decks: Deck[] };
    expect(mine.decks.map((d) => d.name)).toEqual(["Zombies"]);

    expect((await api("/decks?playerId=abc")).status).toBe(400);
  });

  it("updates a deck, including clearing the partner and link", async () => {
    const alex = await createPlayer("Alex");
    const bea = await createPlayer("Bea");
    const deck = await createDeck({
      playerId: alex.id,
      name: "Partners",
      commander: "Thrasios",
      partnerCommander: "Tymna",
      url: "https://moxfield.com/decks/x",
    });
    const res = await api(`/decks/${deck.id}`, {
      method: "PUT",
      json: { playerId: bea.id, name: "Solo", commander: "Kinnan", partnerCommander: "", url: "" },
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { deck: Deck }).deck).toMatchObject({
      playerId: bea.id,
      ownerName: "Bea",
      name: "Solo",
      partnerCommander: null,
      source: "manual",
      url: null,
    });
    expect((await api("/decks/999", { method: "PUT", json: { playerId: bea.id, name: "X", commander: "Y" } })).status).toBe(404);
  });

  it("deletes unused decks but keeps decks that have been played", async () => {
    const alex = await createPlayer("Alex");
    const spare = await createDeck({ playerId: alex.id, name: "Spare", commander: "Kenrith" });
    expect((await api(`/decks/${spare.id}`, { method: "DELETE" })).status).toBe(204);
    expect((await api(`/decks/${spare.id}`)).status).toBe(404);

    const played = await createDeck({ playerId: alex.id, name: "Played", commander: "Kenrith" });
    const gameId = await addGame("2026-12-16", podId);
    await seat(gameId, alex.id, played.id, 1);
    const res = await api(`/decks/${played.id}`, { method: "DELETE" });
    expect(res.status).toBe(409);
    expect((await error(res)).error).toBe("Played has been played in games, so it can't be deleted");
  });
});
