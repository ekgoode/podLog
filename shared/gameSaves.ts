import type { Game, GameInput } from "./types";

/**
 * Whether a failed save is worth trying again by itself: no connection (0),
 * timeouts, rate limits and server errors. Anything else (a 400 about the
 * input, a 404 for a deleted game, a 409) won't fix itself.
 */
export function isRetryableStatus(status: number): boolean {
  return status === 0 || status === 408 || status === 429 || status >= 500;
}

/**
 * The game as it will be once `input` is saved, for showing unsaved changes
 * straight away. Seats are matched by player; a seat that isn't in the input
 * is left out.
 */
export function applyGameInput(game: Game, input: GameInput): Game {
  const result = input.result ?? null;
  return {
    ...game,
    playedOn: input.playedOn,
    status: result ? "finished" : "in_progress",
    result,
    winType: result === "win" ? (input.winType ?? null) : null,
    turns: input.turns ?? null,
    notes: input.notes ?? null,
    seats: input.seats.flatMap((s, i) => {
      const seat = game.seats.find((g) => g.playerId === s.playerId);
      if (!seat) return [];
      const knockedOutTurn = s.knockedOutTurn ?? null;
      return [
        {
          ...seat,
          seat: i + 1,
          knockedOutTurn,
          knockedOutById: knockedOutTurn === null ? null : (s.knockedOutById ?? null),
          won: result === "win" && input.winnerId === s.playerId,
        },
      ];
    }),
  };
}
