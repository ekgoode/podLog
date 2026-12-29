import { env, exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type { ApiError, Deck, Game, GameInput, GameSummary, Player, PodSummary } from "../shared/types";
import { gameToInput } from "../shared/types";

function as(email: string) {
  return (path: string, init: { method?: string; json?: unknown } = {}) =>
    exports.default.fetch(
      new Request(`https://podlog.test/api${path}`, {
        method: init.method ?? "GET",
        headers: { "x-podlog-dev-user": email, ...(init.json === undefined ? {} : { "content-type": "application/json" }) },
        body: init.json === undefined ? undefined : JSON.stringify(init.json),
      }),
    );
}
const alex = as("alex@example.com");
const bea = as("bea@example.com");

async function body<T>(res: Response, status = 200): Promise<T> {
  const data = (await res.json()) as T;
  expect(res.status, JSON.stringify(data)).toBe(status);
  return data;
}

let pod: PodSummary;
let p: Record<"alex" | "bea" | "sam", Player>;
let d: Record<"alex" | "bea" | "sam", Deck>;

beforeEach(async () => {
  pod = (await body<{ pod: PodSummary }>(await alex("/pods", { method: "POST", json: { name: "Pod" } }), 201)).pod;
  const players = (await body<{ players: Player[] }>(await alex(`/pods/${pod.id}/players`))).players;
  const make = async (name: string) =>
    (await body<{ player: Player }>(await alex(`/pods/${pod.id}/players`, { method: "POST", json: { name } }), 201)).player;
  p = { alex: players[0]!, bea: await make("Bea"), sam: await make("Sam") };
  // Alex has an account, so his deck is his own; Bea and Sam have none, so theirs are the pod's.
  const deck = async (owner: Player, name: string) =>
    owner.userId !== null
      ? (await body<{ deck: Deck }>(await alex("/me/decks", { method: "POST", json: { name, commander: `${name} commander` } }), 201)).deck
      : (await body<{ deck: Deck }>(await alex(`/pods/${pod.id}/decks`, { method: "POST", json: { playerId: owner.id, name, commander: `${name} commander` } }), 201)).deck;
  d = { alex: await deck(p.alex, "Elves"), bea: await deck(p.bea, "Zombies"), sam: await deck(p.sam, "Dragons") };
});

const seats = () => [
  { playerId: p.alex.id, deckId: d.alex.id },
  { playerId: p.bea.id, deckId: d.bea.id },
  { playerId: p.sam.id, deckId: d.sam.id },
];

const create = async (input: Partial<GameInput> = {}) =>
  (await body<{ game: Game }>(await alex(`/pods/${pod.id}/games`, { method: "POST", json: { playedOn: "2026-12-20", seats: seats(), ...input } }), 201)).game;

describe("games API", () => {
  it("starts a game in progress, then tracks knock-outs and finishes it", async () => {
    const game = await create();
    expect(game).toMatchObject({ status: "in_progress", result: null, playedOn: "2026-12-20" });
    expect(game.seats.map((s) => [s.seat, s.playerName, s.deckName])).toEqual([
      [1, "Alex", "Elves"],
      [2, "Bea", "Zombies"],
      [3, "Sam", "Dragons"],
    ]);

    const input = gameToInput(game);
    input.seats[1] = { ...input.seats[1]!, knockedOutTurn: 6, knockedOutById: p.alex.id };
    const tracked = (await body<{ game: Game }>(await alex(`/pods/${pod.id}/games/${game.id}`, { method: "PUT", json: input }))).game;
    expect(tracked.seats[1]).toMatchObject({ knockedOutTurn: 6, knockedOutById: p.alex.id, won: false });
    expect(tracked.status).toBe("in_progress");

    const finished = (
      await body<{ game: Game }>(
        await alex(`/pods/${pod.id}/games/${game.id}`, {
          method: "PUT",
          json: { ...gameToInput(tracked), result: "win", winnerId: p.alex.id, winType: "Combat damage", turns: 9, notes: "Big Overrun\\nGG" },
        }),
      )
    ).game;
    expect(finished).toMatchObject({ status: "finished", result: "win", winType: "Combat damage", turns: 9 });
    expect(finished.seats.map((s) => s.won)).toEqual([true, false, false]);

    // Saving the same thing again changes nothing, even though it's finished.
    const again = (await body<{ game: Game }>(await alex(`/pods/${pod.id}/games/${game.id}`, { method: "PUT", json: gameToInput(finished) }))).game;
    expect(again).toEqual(finished);

    const list = (await body<{ games: GameSummary[] }>(await alex(`/pods/${pod.id}/games`))).games;
    expect(list).toEqual([
      { id: game.id, playedOn: "2026-12-20", status: "finished", result: "win", winType: "Combat damage", turns: 9, winnerName: "Alex", playerNames: ["Alex", "Bea", "Sam"], bracket: null },
    ]);
  });

  it("logs a finished game in one go, including draws and borrowed decks", async () => {
    const borrowed = seats();
    borrowed[2] = { playerId: p.sam.id, deckId: d.alex.id };
    const draw = await create({ seats: borrowed, result: "draw", turns: 12 });
    expect(draw).toMatchObject({ status: "finished", result: "draw", winType: null });
    expect(draw.seats[2]).toMatchObject({ playerName: "Sam", deckName: "Elves", deckOwnerName: "Alex" });
  });

  it("can reseat, reorder and drop players", async () => {
    const game = await create({ result: "win", winnerId: p.bea.id });
    const input = gameToInput(game);
    input.seats = [input.seats[1]!, input.seats[0]!]; // Sam left; Bea went first
    const saved = (await body<{ game: Game }>(await alex(`/pods/${pod.id}/games/${game.id}`, { method: "PUT", json: input }))).game;
    expect(saved.seats.map((s) => [s.seat, s.playerName, s.won])).toEqual([
      [1, "Bea", true],
      [2, "Alex", false],
    ]);
  });

  it("rejects games that don't add up", async () => {
    const bad = async (input: Partial<GameInput>, field: string) => {
      const res = await alex(`/pods/${pod.id}/games`, { method: "POST", json: { playedOn: "2026-12-20", seats: seats(), ...input } });
      const err = await body<ApiError>(res, 400);
      expect(err.field, err.error).toBe(field);
    };
    await bad({ seats: seats().slice(0, 1) }, "seats");
    await bad({ seats: [...seats(), ...seats().slice(0, 1)] }, "seats");
    await bad({ playedOn: "2026-02-30" }, "playedOn");
    await bad({ playedOn: "2999-01-01" }, "playedOn");
    await bad({ result: "win" }, "winnerId");
    await bad({ result: "win", winnerId: 999999 }, "winnerId");
    const ko = seats();
    ko[0] = { ...ko[0]!, knockedOutTurn: 4 } as never;
    await bad({ seats: ko, result: "win", winnerId: p.alex.id }, "winnerId");
    await bad({ seats: ko, turns: 3 }, "turns");
    const self = seats();
    self[1] = { ...self[1]!, knockedOutTurn: 4, knockedOutById: p.bea.id } as never;
    await bad({ seats: self }, "seats");
    const noTurn = seats();
    noTurn[1] = { ...noTurn[1]!, knockedOutById: p.alex.id } as never;
    await bad({ seats: noTurn }, "seats");
    await bad({ turns: 0 }, "turns");
    await bad({ notes: "x".repeat(1001) }, "notes");
  });

  it("keeps other pods' players and decks out", async () => {
    const other = (await body<{ pod: PodSummary }>(await bea("/pods", { method: "POST", json: { name: "Other" } }), 201)).pod;
    const outsider = seats();
    outsider[2] = { playerId: other.playerId!, deckId: d.sam.id };
    const res = await alex(`/pods/${pod.id}/games`, { method: "POST", json: { playedOn: "2026-12-20", seats: outsider } });
    expect((await body<ApiError>(res, 400)).error).toMatch(/isn't in this pod/);

    const game = await create();
    expect((await bea(`/pods/${other.id}/games/${game.id}`)).status).toBe(404);
    expect((await bea(`/pods/${pod.id}/games`)).status).toBe(404);
  });

  it("only lets editors and the owner log, edit and delete games", async () => {
    const game = await create();
    const created = await body<{ invite: { token: string } }>(await alex(`/pods/${pod.id}/invites`, { method: "POST", json: { role: "member" } }), 201);
    await body(await bea(`/invites/${created.invite.token}/accept`, { method: "POST" }));

    expect((await bea(`/pods/${pod.id}/games/${game.id}`)).status).toBe(200);
    expect((await bea(`/pods/${pod.id}/games`, { method: "POST", json: { playedOn: "2026-12-20", seats: seats() } })).status).toBe(403);
    expect((await bea(`/pods/${pod.id}/games/${game.id}`, { method: "PUT", json: gameToInput(game) })).status).toBe(403);
    expect((await bea(`/pods/${pod.id}/games/${game.id}`, { method: "DELETE" })).status).toBe(403);

    expect((await alex(`/pods/${pod.id}/games/${game.id}`, { method: "DELETE" })).status).toBe(204);
    expect((await alex(`/pods/${pod.id}/games/${game.id}`)).status).toBe(404);
    const left = await env.DB.prepare("SELECT COUNT(*) AS n FROM game_players").first<{ n: number }>();
    expect(left!.n).toBe(0);
  });

  it("makes played players and decks undeletable", async () => {
    await create({ result: "win", winnerId: p.sam.id });
    expect((await alex(`/pods/${pod.id}/decks/${d.bea.id}`, { method: "DELETE" })).status).toBe(409);
    expect((await alex(`/pods/${pod.id}/players/${p.bea.id}`, { method: "DELETE" })).status).toBe(409);
  });
});
