import { exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { csvCell } from "../worker/csv";
import type { Deck, Player, PodSummary } from "../shared/types";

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
const zoe = as("zoe@example.com");
const post = async <T>(path: string, json: unknown) => (await (await alex(path, { method: "POST", json })).json()) as T;

/** Simple CSV reader for checking the files (handles quotes). */
function parse(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') (cell += '"'), i++;
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") row.push(cell), (cell = "");
    else if (c === "\r") continue;
    else if (c === "\n") row.push(cell), rows.push(row), (row = []), (cell = "");
    else cell += c;
  }
  return rows;
}
/** Reads a download: it must start with the UTF-8 byte order mark (for Excel). */
const records = async (res: Response) => {
  const bytes = new Uint8Array(await res.arrayBuffer());
  expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  const [header, ...rows] = parse(new TextDecoder("utf-8").decode(bytes));
  return rows.map((r) => Object.fromEntries(header!.map((h, i) => [h, r[i]])));
};

let pod: PodSummary;
let p: Record<"alex" | "bea" | "sam" | "kim", Player>;
let d: Record<"alex" | "bea" | "sam", Deck>;

beforeEach(async () => {
  pod = (await post<{ pod: PodSummary }>("/pods", { name: "Thursday Night!" })).pod;
  const players = ((await (await alex(`/pods/${pod.id}/players`)).json()) as { players: Player[] }).players;
  const make = async (name: string) => (await post<{ player: Player }>(`/pods/${pod.id}/players`, { name })).player;
  p = { alex: players[0]!, bea: await make("Bea"), sam: await make("=Sam"), kim: await make("Kim") };
  d = {
    alex: (await post<{ deck: Deck }>("/me/decks", { name: "Elves", commander: "Elves commander", bracket: "3" })).deck,
    bea: (await post<{ deck: Deck }>(`/pods/${pod.id}/decks`, { playerId: p.bea.id, name: 'Zombies, "Big"', commander: "Z", bracket: "3" })).deck,
    sam: (await post<{ deck: Deck }>(`/pods/${pod.id}/decks`, { playerId: p.sam.id, name: "Dragons", commander: "D", bracket: "cedh" })).deck,
  };
});

describe("downloads", () => {
  it("escapes cells and keeps formulas from running", () => {
    expect([csvCell("plain"), csvCell('a "b", c'), csvCell("=SUM(A1)"), csvCell("-5 life"), csvCell(3), csvCell(null), csvCell(true)]).toEqual([
      "plain", '"a ""b"", c"', "'=SUM(A1)", "'-5 life", "3", "", "yes",
    ]);
  });

  it("gives every game, one row per seat, as a named file", async () => {
    await post(`/pods/${pod.id}/games`, {
      playedOn: "2026-12-20",
      seats: [
        { playerId: p.alex.id, deckId: d.alex.id, knockedOutTurn: 7, knockedOutById: p.bea.id },
        // Sam borrows Bea's deck.
        { playerId: p.sam.id, deckId: d.bea.id, knockedOutTurn: 5, knockedOutById: p.bea.id },
        { playerId: p.bea.id, deckId: d.sam.id },
      ],
      result: "win", winnerId: p.bea.id, winType: "Combat", turns: 8, notes: "Close,\nfun",
    });
    await post(`/pods/${pod.id}/games`, { playedOn: "2026-12-27", seats: [{ playerId: p.alex.id, deckId: d.alex.id }, { playerId: p.bea.id, deckId: d.bea.id }] });

    const res = await alex(`/pods/${pod.id}/export/games.csv`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(res.headers.get("content-disposition")).toMatch(/^attachment; filename="podlog-thursday-night-games-\d{4}-\d{2}-\d{2}\.csv"$/);
    const rows = await records(res);
    expect(rows).toHaveLength(5);
    expect(rows[0]).toMatchObject({
      Date: "2026-12-20", Status: "finished", Result: "win", Winner: "Bea", "Win type": "Combat", Turns: "8",
      "Game bracket": "3", Notes: "Close,\nfun", Seat: "1", Player: "Alex", Deck: "Elves", "Deck bracket": "3",
      "Deck owner": "Alex", Borrowed: "no", Won: "no", "Knocked out on turn": "7", "Knocked out by": "Bea",
    });
    expect(rows[1]).toMatchObject({ Player: "'=Sam", Deck: 'Zombies, "Big"', "Deck owner": "Bea", Borrowed: "yes" });
    expect(rows[2]).toMatchObject({ Player: "Bea", Deck: "Dragons", "Deck bracket": "cEDH", Won: "yes", "Knocked out on turn": "" });
    expect(rows[3]).toMatchObject({ Date: "2026-12-27", Status: "in progress", Result: "", Winner: "" });
  });

  it("gives players and decks with their record, including players without decks", async () => {
    await post(`/pods/${pod.id}/games`, {
      playedOn: "2026-12-20",
      seats: [{ playerId: p.alex.id, deckId: d.alex.id }, { playerId: p.bea.id, deckId: d.bea.id, knockedOutTurn: 4, knockedOutById: p.alex.id }],
      result: "win", winnerId: p.alex.id,
    });
    const res = await alex(`/pods/${pod.id}/export/decks.csv`);
    expect(res.headers.get("content-disposition")).toContain("podlog-thursday-night-players-and-decks-");
    const rows = await records(res);
    expect(rows.map((r) => [r.Player, r["Has an account"], r.Deck, r.Bracket, r["Games (finished)"], r.Wins])).toEqual([
      ["'=Sam", "no", "Dragons", "cEDH", "0", "0"],
      ["Alex", "yes", "Elves", "3", "1", "1"],
      ["Bea", "no", 'Zombies, "Big"', "3", "1", "0"],
      ["Kim", "no", "", "", "", ""],
    ]);
  });

  it("is only for the pod's members", async () => {
    expect((await zoe(`/pods/${pod.id}/export/games.csv`)).status).toBe(404);
    expect((await zoe(`/pods/${pod.id}/export/decks.csv`)).status).toBe(404);
  });
});
