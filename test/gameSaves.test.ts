import { describe, expect, it } from "vitest";
import { applyGameInput, isRetryableStatus } from "../shared/gameSaves";
import { gameToInput, type Game } from "../shared/types";

const seat = (n: number, playerId: number, name: string) => ({
  seat: n,
  playerId,
  playerName: name,
  deckId: playerId * 10,
  deckName: `${name}'s deck`,
  commander: "Commander",
  partnerCommander: null,
  colorIdentity: "G",
  deckOwnerName: name,
  deckBorrowed: false,
  deckBracket: null,
  knockedOutTurn: null,
  knockedOutById: null,
  won: false,
});

const game: Game = {
  id: 1,
  playedOn: "2026-12-20",
  status: "in_progress",
  result: null,
  winType: null,
  turns: null,
  notes: null,
  bracket: null,
  seats: [seat(1, 1, "Alex"), seat(2, 2, "Bea"), seat(3, 3, "Sam")],
};

describe("unsaved game changes", () => {
  it("retries only failures that can fix themselves", () => {
    expect([0, 408, 429, 500, 502, 503].every(isRetryableStatus)).toBe(true);
    expect([400, 401, 403, 404, 409].some(isRetryableStatus)).toBe(false);
  });

  it("shows a knock-out before it's saved", () => {
    const input = gameToInput(game);
    input.seats[1] = { ...input.seats[1]!, knockedOutTurn: 6, knockedOutById: 1 };
    const shown = applyGameInput(game, input);
    expect(shown.seats[1]).toMatchObject({ playerName: "Bea", knockedOutTurn: 6, knockedOutById: 1, won: false });
    expect(shown.status).toBe("in_progress");
  });

  it("shows the result before it's saved, and clears it on reopening", () => {
    const finished = applyGameInput(game, { ...gameToInput(game), result: "win", winnerId: 3, winType: "Combo", turns: 9, notes: "Close one" });
    expect(finished).toMatchObject({ status: "finished", result: "win", winType: "Combo", turns: 9, notes: "Close one" });
    expect(finished.seats.map((s) => s.won)).toEqual([false, false, true]);
    const reopened = applyGameInput(finished, { ...gameToInput(finished), result: null, winnerId: null, winType: null });
    expect(reopened).toMatchObject({ status: "in_progress", result: null, winType: null });
    expect(reopened.seats.some((s) => s.won)).toBe(false);
  });

  it("changes back to the saved game exactly", () => {
    expect(applyGameInput(game, gameToInput(game))).toEqual(game);
  });
});
