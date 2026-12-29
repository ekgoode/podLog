import { env, exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type { Deck, GameInput, MyStats, Player, PodStats, PodSummary } from "../shared/types";
import { gameBracket, rankStandings, rangeStart, type GameSummary } from "../shared/types";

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

const newPod = async (name: string) => (await body<{ pod: PodSummary }>(await alex("/pods", { method: "POST", json: { name } }), 201)).pod;
const addPlayer = async (podId: number, name: string) =>
  (await body<{ player: Player }>(await alex(`/pods/${podId}/players`, { method: "POST", json: { name } }), 201)).player;
const myDeck = async (who: typeof alex, name: string, commander: string) =>
  (await body<{ deck: Deck }>(await who("/me/decks", { method: "POST", json: { name, commander } }), 201)).deck;
const podDeck = async (podId: number, playerId: number, name: string, commander: string) =>
  (await body<{ deck: Deck }>(await alex(`/pods/${podId}/decks`, { method: "POST", json: { playerId, name, commander } }), 201)).deck;
const game = async (podId: number, input: GameInput) => body(await alex(`/pods/${podId}/games`, { method: "POST", json: input }), 201);

/** Bea joins a pod as a member, linked to a player with this name. */
async function beaJoins(podId: number, name: string): Promise<Player> {
  await bea("/me");
  const { id } = (await env.DB.prepare("SELECT id FROM users WHERE email = 'bea@example.com'").first<{ id: number }>())!;
  await env.DB.prepare("INSERT INTO pod_members (pod_id, user_id, role) VALUES (?, ?, 'member')").bind(podId, id).run();
  const row = await env.DB.prepare("INSERT INTO players (pod_id, name, user_id) VALUES (?, ?, ?) RETURNING id").bind(podId, name, id).first<{ id: number }>();
  return { id: row!.id } as Player;
}

let thursday: PodSummary;
let work: PodSummary;

beforeEach(async () => {
  thursday = await newPod("Thursday");
  work = await newPod("Work");
  const alexIn = async (podId: number) => (await body<{ players: Player[] }>(await alex(`/pods/${podId}/players`))).players[0]!;
  const a1 = await alexIn(thursday.id);
  const a2 = await alexIn(work.id);
  const b1 = await beaJoins(thursday.id, "Bea");
  const b2 = await beaJoins(work.id, "Beatrice");
  const sam = await addPlayer(thursday.id, "Sam");
  const kim = await addPlayer(work.id, "Kim");
  const elves = await myDeck(alex, "Elves", "Lathril, Blade of the Elves");
  const zombies = await myDeck(bea, "Zombies", "Wilhelt, the Rotcleaver");
  const karn = await podDeck(thursday.id, sam.id, "Karn", "Karn, Silver Golem");
  const simic = await podDeck(work.id, kim.id, "Simic", "Thrasios, Triton Hero");

  const t = (seats: [Player, Deck, number?, Player?][]) =>
    seats.map(([p, d, turn, by]) => ({ playerId: p.id, deckId: d.id, knockedOutTurn: turn ?? null, knockedOutById: by?.id ?? null }));
  // Thursday: Bea knocks Alex out and Sam wins by combo; Alex wins; a draw; one game still going.
  await game(thursday.id, {
    playedOn: "2026-10-05",
    seats: t([[a1, elves, 5, b1], [b1, zombies, 7, sam], [sam, karn]]),
    result: "win",
    winnerId: sam.id,
    winType: "Combo",
    turns: 8,
  });
  await game(thursday.id, {
    playedOn: "2026-12-01",
    seats: t([[a1, elves], [b1, zombies, 9, a1], [sam, karn, 10, a1]]),
    result: "win",
    winnerId: a1.id,
    winType: "Combat damage",
    turns: 10,
  });
  await game(thursday.id, { playedOn: "2026-12-02", seats: t([[a1, elves], [b1, zombies], [sam, karn]]), result: "draw", turns: 6 });
  await game(thursday.id, { playedOn: "2026-12-03", seats: t([[a1, elves], [sam, karn]]) });
  // Work: Beatrice (Bea again) knocks Alex out and wins.
  await game(work.id, {
    playedOn: "2026-12-10",
    seats: t([[a2, elves, 4, b2], [b2, zombies], [kim, simic, 6, b2]]),
    result: "win",
    winnerId: b2.id,
  });
});

describe("my stats", () => {
  it("counts finished games in every pod, with recent games, months and nemesis", async () => {
    const { stats } = await body<{ stats: MyStats }>(await alex("/me/stats"));
    expect(stats).toMatchObject({ games: 4, wins: 1, draws: 1 });
    expect(stats.byColor).toMatchObject({ B: { games: 4, wins: 1 }, G: { games: 4, wins: 1 }, W: { games: 0, wins: 0 } });
    expect(stats.byIdentity).toEqual([{ colorIdentity: "BG", games: 4, wins: 1 }]);
    expect(stats.decks).toEqual([{ id: expect.any(Number), name: "Elves", detail: "Alex", colorIdentity: "BG", games: 4, wins: 1 }]);
    expect(stats.recent.map((g) => [g.playedOn, g.podName, g.deckName, g.colorIdentity, g.result, g.knockedOutTurn, g.knockedOutByName])).toEqual([
      ["2026-12-10", "Work", "Elves", "BG", "out", 4, "Beatrice"],
      ["2026-12-02", "Thursday", "Elves", "BG", "draw", null, null],
      ["2026-12-01", "Thursday", "Elves", "BG", "won", null, null],
      ["2026-10-05", "Thursday", "Elves", "BG", "out", 5, "Bea"],
    ]);
    expect(stats.months.map((m) => [m.month, m.games, m.wins, m.colors.B, m.colors.G, m.colors.W])).toEqual([
      ["2026-10", 1, 0, 1, 1, 0],
      ["2026-11", 0, 0, 0, 0, 0],
      ["2026-12", 3, 1, 3, 3, 0],
    ]);
    // Bea and Beatrice are one person (one account) in two pods; the latest name is used.
    expect(stats.nemeses).toEqual([
      {
        name: "Beatrice",
        pods: [
          { id: thursday.id, name: "Thursday" },
          { id: work.id, name: "Work" },
        ],
        knockouts: 2,
      },
    ]);
  });

  it("follows the time range", async () => {
    const { stats } = await body<{ stats: MyStats }>(await alex("/me/stats?from=2026-12-01"));
    expect(stats).toMatchObject({ games: 3, wins: 1, draws: 1 });
    expect(stats.months.map((m) => m.month)).toEqual(["2026-12"]);
    expect(stats.nemeses).toEqual([{ name: "Beatrice", pods: [{ id: work.id, name: "Work" }], knockouts: 1 }]);
  });

  it("lists everyone tied for nemesis, and nobody when you were never knocked out", async () => {
    const tied = await body<{ stats: MyStats }>(await bea("/me/stats"));
    // Sam and Alex each knocked Bea out once.
    expect(tied.stats.nemeses.map((n) => [n.name, n.knockouts, n.pods.map((p) => p.name)])).toEqual([
      ["Alex", 1, ["Thursday"]],
      ["Sam", 1, ["Thursday"]],
    ]);
    const none = await body<{ stats: MyStats }>(await alex("/me/stats?from=2026-12-11"));
    expect(none.stats).toMatchObject({ games: 0, wins: 0, recent: [], months: [], nemeses: [], byIdentity: [], decks: [] });
  });

  it("refuses a bad date", async () => {
    expect((await alex("/me/stats?from=last-week")).status).toBe(400);
  });
});

describe("pod stats", () => {
  it("summarises the pod's finished games", async () => {
    const { stats } = await body<{ stats: PodStats }>(await alex(`/pods/${thursday.id}/stats`));
    expect(stats).toMatchObject({ games: 3, draws: 1, averageTurns: 8 });
    expect(stats.longest).toMatchObject({ turns: 10, playedOn: "2026-12-01" });
    expect(stats.shortest).toMatchObject({ turns: 6, playedOn: "2026-12-02" });
    expect(stats.winTypes).toEqual([
      { name: "Combat damage", games: 1 },
      { name: "Combo", games: 1 },
    ]);
    expect(stats.months).toEqual([
      { month: "2026-10", games: 1 },
      { month: "2026-11", games: 0 },
      { month: "2026-12", games: 2 },
    ]);
    const byName = (list: PodStats["players"]) => Object.fromEntries(list.map((s) => [s.name, [s.games, s.wins]]));
    expect(byName(stats.players)).toEqual({ Alex: [3, 1], Bea: [3, 0], Sam: [3, 1] });
    expect(byName(stats.commanders)).toEqual({
      "Lathril, Blade of the Elves": [3, 1],
      "Wilhelt, the Rotcleaver": [3, 0],
      "Karn, Silver Golem": [3, 1],
    });
  });

  it("puts unrecorded win types last and follows the time range", async () => {
    const { stats } = await body<{ stats: PodStats }>(await alex(`/pods/${work.id}/stats?from=2026-12-01`));
    expect(stats).toMatchObject({ games: 1, averageTurns: null, longest: null, winTypes: [{ name: "Not recorded", games: 1 }] });
    const empty = await body<{ stats: PodStats }>(await alex(`/pods/${work.id}/stats?from=2027-01-01`));
    expect(empty.stats).toMatchObject({ games: 0, months: [], players: [] });
  });

  it("is only for the pod's members", async () => {
    expect((await as("stranger@example.com")(`/pods/${thursday.id}/stats`)).status).toBe(404);
  });
});

describe("stats helpers", () => {
  it("ranks by win rate once there are enough games", () => {
    const { ranked, unranked } = rankStandings([
      { name: "A", games: 3, wins: 1 },
      { name: "B", games: 4, wins: 2 },
      { name: "C", games: 2, wins: 2 },
      { name: "D", games: 6, wins: 3 },
    ]);
    expect(ranked.map((s) => s.name)).toEqual(["D", "B", "A"]);
    expect(unranked.map((s) => s.name)).toEqual(["C"]);
  });

  it("works out where each range starts from the local date", () => {
    const today = new Date(2026, 11, 29);
    expect(rangeStart("all", today)).toBeNull();
    expect(rangeStart("year", today)).toBe("2026-01-01");
    expect(rangeStart("90d", today)).toBe("2026-10-01");
  });
});

describe("brackets", () => {
  it("takes the most common deck bracket, or the rounded-down average of a tie", () => {
    expect(gameBracket([])).toBeNull();
    expect(gameBracket([null, null])).toBeNull();
    expect(gameBracket(["3", "3", "4"])).toBe("3");
    expect(gameBracket(["2", null, "2", "4"])).toBe("2");
    expect(gameBracket(["2", "4"])).toBe("3");
    expect(gameBracket(["2", "3"])).toBe("2");
    expect(gameBracket(["4", "cedh"])).toBe("5");
    expect(gameBracket(["cedh", "cedh", "1"])).toBe("cedh");
  });

  it("saves a deck's bracket and works out each game's", async () => {
    const elves = (await body<{ decks: Deck[] }>(await alex("/me/decks"))).decks[0]!;
    expect(elves.bracket).toBeNull();
    const save = (bracket: unknown) =>
      alex(`/me/decks/${elves.id}`, { method: "PUT", json: { name: elves.name, commander: elves.commander, bracket } });
    expect(await body<{ error: string; field: string }>(await save("7"), 400)).toMatchObject({ field: "bracket" });
    expect((await body<{ deck: Deck }>(await save("4"))).deck.bracket).toBe("4");
    await body(await bea("/me/decks/" + (await body<{ decks: Deck[] }>(await bea("/me/decks"))).decks[0]!.id, {
      method: "PUT",
      json: { name: "Zombies", commander: "Wilhelt, the Rotcleaver", bracket: "cedh" },
    }));
    // Thursday games: Elves 4, Zombies cEDH, Karn none -> tied -> (4 + 6) / 2 = 5.
    const { games } = await body<{ games: GameSummary[] }>(await alex(`/pods/${thursday.id}/games`));
    const full = games.find((g) => g.playedOn === "2026-12-02")!;
    expect(full.bracket).toBe("5");
    // The in-progress game has only Elves and Karn.
    expect(games.find((g) => g.playedOn === "2026-12-03")!.bracket).toBe("4");
    expect((await body<{ game: { bracket: string } }>(await alex(`/pods/${thursday.id}/games/${full.id}`))).game.bracket).toBe("5");
    const { stats } = await body<{ stats: MyStats }>(await alex("/me/stats"));
    expect(stats.recent[1]).toMatchObject({ playedOn: "2026-12-02", bracket: "5" });
  });
});
