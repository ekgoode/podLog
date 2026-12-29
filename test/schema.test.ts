import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { addDeck, addGame, addPlayer, addRoster, seat } from "./helpers";

const db = () => env.DB;

async function finish(gameId: number, result: "win" | "draw" = "draw") {
  await db().prepare("UPDATE games SET status = 'finished', result = ? WHERE id = ?").bind(result, gameId).run();
}

describe("migrations", () => {
  it("create all four tables", async () => {
    const { results } = await db()
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('players','decks','games','game_players') ORDER BY name")
      .all<{ name: string }>();
    expect(results.map((r) => r.name)).toEqual(["decks", "game_players", "games", "players"]);
  });

  it("enforce foreign keys", async () => {
    await expect(
      env.DB.prepare("INSERT INTO decks (owner_player_id, name, commander) VALUES (9999, 'D', 'C')").run(),
    ).rejects.toThrow(/FOREIGN KEY/);
  });
});

describe("players", () => {
  it("have unique names, ignoring case", async () => {
    await addPlayer("Alex");
    await expect(addPlayer("alex")).rejects.toThrow(/UNIQUE/);
  });

  it("need a non-blank name", async () => {
    await expect(addPlayer("   ")).rejects.toThrow(/CHECK/);
  });
});

describe("decks", () => {
  it("store an optional partner commander and a source", async () => {
    const owner = await addPlayer("Sam");
    await db()
      .prepare(
        "INSERT INTO decks (owner_player_id, name, commander, partner_commander, source, url) VALUES (?, ?, ?, ?, ?, ?)",
      )
      .bind(owner, "Partners", "Thrasios, Triton Hero", "Tymna the Weaver", "moxfield", "https://moxfield.com/decks/abc")
      .run();
    const deck = await db().prepare("SELECT * FROM decks WHERE owner_player_id = ?").bind(owner).first();
    expect(deck).toMatchObject({ partner_commander: "Tymna the Weaver", source: "moxfield" });
  });

  it("default to a manual source with no URL", async () => {
    const owner = await addPlayer("Sam");
    const id = await addDeck(owner);
    expect(await db().prepare("SELECT source, url FROM decks WHERE id = ?").bind(id).first()).toEqual({
      source: "manual",
      url: null,
    });
  });

  it("only accept archidekt, moxfield or manual as the source", async () => {
    const owner = await addPlayer("Sam");
    await expect(
      db().prepare("INSERT INTO decks (owner_player_id, name, commander, source, url) VALUES (?, 'D', 'C', 'tappedout', 'https://x.test')").bind(owner).run(),
    ).rejects.toThrow(/CHECK/);
  });

  it("need a URL when imported", async () => {
    const owner = await addPlayer("Sam");
    await expect(
      db().prepare("INSERT INTO decks (owner_player_id, name, commander, source) VALUES (?, 'D', 'C', 'archidekt')").bind(owner).run(),
    ).rejects.toThrow(/CHECK/);
  });

  it("have unique names per owner", async () => {
    const owner = await addPlayer("Sam");
    await addDeck(owner, "Same");
    await expect(addDeck(owner, "Same")).rejects.toThrow(/UNIQUE/);
  });
});

describe("games", () => {
  it("start in progress with no result", async () => {
    const id = await addGame();
    expect(await db().prepare("SELECT status, result FROM games WHERE id = ?").bind(id).first()).toEqual({
      status: "in_progress",
      result: null,
    });
  });

  it("need a real YYYY-MM-DD date", async () => {
    await expect(addGame("16/12/2026")).rejects.toThrow(/CHECK/);
    await expect(addGame("2026-02-30")).rejects.toThrow(/CHECK/);
  });

  it("need a result once finished, and none before", async () => {
    const pod = await addRoster(2);
    const id = await addGame();
    for (const [i, p] of pod.entries()) await seat(id, p.playerId, p.deckId, i + 1);
    await expect(db().prepare("UPDATE games SET status = 'finished' WHERE id = ?").bind(id).run()).rejects.toThrow(/CHECK/);
    await expect(db().prepare("UPDATE games SET result = 'win' WHERE id = ?").bind(id).run()).rejects.toThrow(/CHECK/);
    await finish(id, "win");
  });

  it("only have a win type when someone won", async () => {
    const pod = await addRoster(2);
    const id = await addGame();
    for (const [i, p] of pod.entries()) await seat(id, p.playerId, p.deckId, i + 1);
    await expect(db().prepare("UPDATE games SET win_type = 'combo' WHERE id = ?").bind(id).run()).rejects.toThrow(/CHECK/);
    await expect(
      db().prepare("UPDATE games SET status = 'finished', result = 'draw', win_type = 'combo' WHERE id = ?").bind(id).run(),
    ).rejects.toThrow(/CHECK/);
    await db().prepare("UPDATE games SET status = 'finished', result = 'win', win_type = 'combo' WHERE id = ?").bind(id).run();
  });

  it("need a positive number of turns", async () => {
    const id = await addGame();
    await expect(db().prepare("UPDATE games SET turns = 0 WHERE id = ?").bind(id).run()).rejects.toThrow(/CHECK/);
  });
});

describe("game players", () => {
  it("allow one seat per player per game", async () => {
    const [a] = await addRoster(1);
    const id = await addGame();
    await seat(id, a!.playerId, a!.deckId, 1);
    await expect(seat(id, a!.playerId, a!.deckId, 2)).rejects.toThrow(/UNIQUE/);
  });

  it("do not share seats", async () => {
    const [a, b] = await addRoster(2);
    const id = await addGame();
    await seat(id, a!.playerId, a!.deckId, 1);
    await expect(seat(id, b!.playerId, b!.deckId, 1)).rejects.toThrow(/UNIQUE/);
  });

  it("support 2 to 6 players and no more", async () => {
    const pod = await addRoster(7);
    const id = await addGame();
    for (const [i, p] of pod.slice(0, 6).entries()) await seat(id, p.playerId, p.deckId, i + 1);
    await expect(seat(id, pod[6]!.playerId, pod[6]!.deckId, 7)).rejects.toThrow(/CHECK/);
    await expect(seat(id, pod[6]!.playerId, pod[6]!.deckId, 0)).rejects.toThrow(/CHECK/);
    await finish(id);
  });

  it("need at least 2 players to finish a game", async () => {
    const [a, b] = await addRoster(2);
    const id = await addGame();
    await expect(finish(id)).rejects.toThrow(/at least 2 players/);
    await seat(id, a!.playerId, a!.deckId, 1);
    await expect(finish(id)).rejects.toThrow(/at least 2 players/);
    await seat(id, b!.playerId, b!.deckId, 2);
    await finish(id);
  });

  it("cannot insert a game that is already finished", async () => {
    await expect(
      db().prepare("INSERT INTO games (played_on, status, result) VALUES ('2026-12-16', 'finished', 'draw')").run(),
    ).rejects.toThrow(/at least 2 players/);
  });

  it("keep at least 2 players in a finished game", async () => {
    const [a, b, c] = await addRoster(3);
    const id = await addGame();
    const rowA = await seat(id, a!.playerId, a!.deckId, 1);
    const rowB = await seat(id, b!.playerId, b!.deckId, 2);
    await seat(id, c!.playerId, c!.deckId, 3);
    await finish(id);
    await db().prepare("DELETE FROM game_players WHERE id = ?").bind(rowA).run();
    await expect(db().prepare("DELETE FROM game_players WHERE id = ?").bind(rowB).run()).rejects.toThrow(/at least 2 players/);
    const other = await addGame();
    await expect(db().prepare("UPDATE game_players SET game_id = ? WHERE id = ?").bind(other, rowB).run()).rejects.toThrow(/at least 2 players/);
  });

  it("are removed with their game", async () => {
    const [a, b] = await addRoster(2);
    const id = await addGame();
    await seat(id, a!.playerId, a!.deckId, 1);
    await seat(id, b!.playerId, b!.deckId, 2);
    await finish(id);
    await db().prepare("DELETE FROM games WHERE id = ?").bind(id).run();
    const left = await db().prepare("SELECT COUNT(*) AS n FROM game_players WHERE game_id = ?").bind(id).first<{ n: number }>();
    expect(left!.n).toBe(0);
  });

  it("have at most one winner, who was not knocked out", async () => {
    const [a, b] = await addRoster(2);
    const id = await addGame();
    const rowA = await seat(id, a!.playerId, a!.deckId, 1);
    const rowB = await seat(id, b!.playerId, b!.deckId, 2);
    await db().prepare("UPDATE game_players SET won = 1 WHERE id = ?").bind(rowA).run();
    await expect(db().prepare("UPDATE game_players SET won = 1 WHERE id = ?").bind(rowB).run()).rejects.toThrow(/UNIQUE/);
    await expect(db().prepare("UPDATE game_players SET knocked_out_turn = 5 WHERE id = ?").bind(rowA).run()).rejects.toThrow(/CHECK/);
  });

  it("record who knocked a player out, but not themselves", async () => {
    const [a, b] = await addRoster(2);
    const id = await addGame();
    const rowB = await seat(id, b!.playerId, b!.deckId, 2);
    await seat(id, a!.playerId, a!.deckId, 1);
    await expect(
      db().prepare("UPDATE game_players SET knocked_out_turn = 4, knocked_out_by_player_id = ? WHERE id = ?").bind(b!.playerId, rowB).run(),
    ).rejects.toThrow(/CHECK/);
    await expect(
      db().prepare("UPDATE game_players SET knocked_out_by_player_id = ? WHERE id = ?").bind(a!.playerId, rowB).run(),
    ).rejects.toThrow(/CHECK/);
    await db().prepare("UPDATE game_players SET knocked_out_turn = 4, knocked_out_by_player_id = ? WHERE id = ?").bind(a!.playerId, rowB).run();
  });
});
