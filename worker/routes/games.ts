import { gameBracket, type Bracket, type Game, type GameSeat, type GameSummary } from "../../shared/types";
import { requireRole, type PodCtx } from "../context";
import { HttpError, constraintKind, json, notFound, readJson } from "../http";
import { POD_DECKS } from "../deckSql";
import { validateGame } from "../validate";

type ValidGame = ReturnType<typeof validateGame>;

const SELECT_SUMMARY = `
  SELECT g.id, g.played_on AS playedOn, g.status, g.result, g.win_type AS winType, g.turns,
         (SELECT p.name FROM game_players gp JOIN players p ON p.id = gp.player_id
          WHERE gp.game_id = g.id AND gp.won = 1) AS winnerName,
         (SELECT json_group_array(name) FROM (
            SELECT p.name FROM game_players gp JOIN players p ON p.id = gp.player_id
            WHERE gp.game_id = g.id ORDER BY gp.seat)) AS playerNames,
         (SELECT json_group_array(d.bracket) FROM game_players gp JOIN decks d ON d.id = gp.deck_id
          WHERE gp.game_id = g.id) AS deckBrackets
  FROM games g`;

export async function listGames(ctx: PodCtx): Promise<Response> {
  const { results } = await ctx.db
    .prepare(`${SELECT_SUMMARY} WHERE g.pod_id = ? ORDER BY g.played_on DESC, g.id DESC LIMIT 500`)
    .bind(ctx.pod.id)
    .all<Omit<GameSummary, "playerNames" | "bracket"> & { playerNames: string; deckBrackets: string }>();
  const games: GameSummary[] = results.map(({ deckBrackets, ...g }) => ({
    ...g,
    playerNames: JSON.parse(g.playerNames) as string[],
    bracket: gameBracket(JSON.parse(deckBrackets) as (Bracket | null)[]),
  }));
  return json({ games });
}

async function getGame(ctx: PodCtx, id: number): Promise<Game> {
  const [gameRows, seatRows] = await ctx.db.batch([
    ctx.db
      .prepare(
        `SELECT id, played_on AS playedOn, status, result, win_type AS winType, turns, notes
         FROM games WHERE id = ? AND pod_id = ?`,
      )
      .bind(id, ctx.pod.id),
    ctx.db
      .prepare(
        `SELECT gp.seat, gp.player_id AS playerId, p.name AS playerName,
                gp.deck_id AS deckId, d.name AS deckName, d.commander, d.partner_commander AS partnerCommander,
                d.color_identity AS colorIdentity, d.bracket AS deckBracket,
                COALESCE(op.name, lp.name, u.display_name) AS deckOwnerName,
                NOT (d.owner_player_id IS gp.player_id OR (d.owner_user_id IS NOT NULL AND d.owner_user_id IS p.user_id))
                  AS deckBorrowed,
                gp.knocked_out_turn AS knockedOutTurn,
                gp.knocked_out_by_player_id AS knockedOutById, gp.won
         FROM game_players gp
         JOIN games g ON g.id = gp.game_id AND g.pod_id = ?
         JOIN players p ON p.id = gp.player_id
         JOIN decks d ON d.id = gp.deck_id
         LEFT JOIN players op ON op.id = d.owner_player_id
         LEFT JOIN users u ON u.id = d.owner_user_id
         LEFT JOIN players lp ON lp.user_id = d.owner_user_id AND lp.pod_id = g.pod_id
         WHERE gp.game_id = ?
         ORDER BY gp.seat`,
      )
      .bind(ctx.pod.id, id),
  ]);
  const game = gameRows?.results[0] as Omit<Game, "seats" | "bracket"> | undefined;
  if (!game) throw notFound("Game");
  const seats = (seatRows?.results ?? []) as (Omit<GameSeat, "won" | "deckBorrowed"> & { won: number; deckBorrowed: number })[];
  return {
    ...game,
    seats: seats.map((s) => ({ ...s, won: s.won === 1, deckBorrowed: s.deckBorrowed === 1 })),
    bracket: gameBracket(seats.map((s) => s.deckBracket)),
  };
}

export async function showGame(ctx: PodCtx, id: number): Promise<Response> {
  return json({ game: await getGame(ctx, id) });
}

/**
 * Every player must be in this pod, and every deck one this pod can use: a
 * member's own deck or a pod deck. Decks already in the game stay allowed even
 * if their owner has since left the pod.
 */
async function checkInPod(ctx: PodCtx, input: ValidGame, gameId?: number) {
  const playerIds = input.seats.map((s) => s.playerId);
  const deckIds = [...new Set(input.seats.map((s) => s.deckId))];
  const marks = (n: number) => Array(n).fill("?").join(", ");
  const [players, decks] = await ctx.db.batch<{ id: number }>([
    ctx.db.prepare(`SELECT id FROM players WHERE pod_id = ? AND id IN (${marks(playerIds.length)})`).bind(ctx.pod.id, ...playerIds),
    ctx.db
      .prepare(
        `SELECT id FROM (${POD_DECKS}) WHERE id IN (SELECT value FROM json_each(?2))
         UNION SELECT deck_id FROM game_players WHERE game_id = ?3 AND deck_id IN (SELECT value FROM json_each(?2))`,
      )
      .bind(ctx.pod.id, JSON.stringify(deckIds), gameId ?? 0),
  ]);
  if (players!.results.length !== playerIds.length) throw new HttpError(400, "One of those players isn't in this pod", "seats");
  if (decks!.results.length !== deckIds.length) throw new HttpError(400, "One of those decks can't be played in this pod", "seats");
}

function seatInserts(ctx: PodCtx, gameId: number | "latest", input: ValidGame): D1PreparedStatement[] {
  // For a new game the id isn't known yet: inside the batch's transaction, the
  // game just inserted is the newest one.
  const gameRef = gameId === "latest" ? "(SELECT MAX(id) FROM games)" : "?";
  return input.seats.map((s, i) => {
    const stmt = ctx.db.prepare(
      `INSERT INTO game_players (game_id, player_id, deck_id, seat, knocked_out_turn, knocked_out_by_player_id, won)
       VALUES (${gameRef}, ?, ?, ?, ?, ?, ?)`,
    );
    const values = [s.playerId, s.deckId, i + 1, s.knockedOutTurn, s.knockedOutById, s.playerId === input.winnerId ? 1 : 0];
    return gameId === "latest" ? stmt.bind(...values) : stmt.bind(gameId, ...values);
  });
}

function finalUpdate(ctx: PodCtx, gameId: number | "latest", input: ValidGame): D1PreparedStatement {
  const where = gameId === "latest" ? "id = (SELECT MAX(id) FROM games)" : "id = ?";
  const stmt = ctx.db.prepare(
    `UPDATE games SET played_on = ?, turns = ?, notes = ?, status = ?, result = ?, win_type = ? WHERE ${where}`,
  );
  const values = [input.playedOn, input.turns, input.notes, input.result ? "finished" : "in_progress", input.result, input.winType];
  return gameId === "latest" ? stmt.bind(...values) : stmt.bind(...values, gameId);
}

/** Turns database refusals into readable errors. */
function explain(err: unknown): never {
  const message = err instanceof Error ? err.message : String(err);
  if (message.includes("same pod")) throw new HttpError(400, "Players, decks and the game must all be in this pod", "seats");
  if (constraintKind(err) === "foreign_key") throw new HttpError(409, "A player or deck in this game was just deleted. Reload and try again.");
  throw err;
}

export async function createGame(ctx: PodCtx): Promise<Response> {
  requireRole(ctx, "editor", "log games");
  const input = validateGame(await readJson(ctx.request));
  await checkInPod(ctx, input);
  let results: D1Result[];
  try {
    results = await ctx.db.batch([
      // Games start in progress; the last statement finishes it if there's a result.
      ctx.db.prepare("INSERT INTO games (pod_id, played_on) VALUES (?, ?) RETURNING id").bind(ctx.pod.id, input.playedOn),
      ...seatInserts(ctx, "latest", input),
      finalUpdate(ctx, "latest", input),
    ]);
  } catch (err) {
    explain(err);
  }
  const id = (results[0]!.results[0] as { id: number }).id;
  return json({ game: await getGame(ctx, id) }, { status: 201 });
}

export async function updateGame(ctx: PodCtx, id: number): Promise<Response> {
  requireRole(ctx, "editor", "edit games");
  const input = validateGame(await readJson(ctx.request));
  await getGame(ctx, id);
  await checkInPod(ctx, input, id);
  try {
    await ctx.db.batch([
      // Reopen it first: the triggers protecting finished games would block
      // replacing its seats.
      ctx.db
        .prepare("UPDATE games SET status = 'in_progress', result = NULL, win_type = NULL WHERE id = ? AND pod_id = ?")
        .bind(id, ctx.pod.id),
      ctx.db.prepare("DELETE FROM game_players WHERE game_id = ?").bind(id),
      ...seatInserts(ctx, id, input),
      finalUpdate(ctx, id, input),
    ]);
  } catch (err) {
    explain(err);
  }
  return json({ game: await getGame(ctx, id) });
}

export async function deleteGame(ctx: PodCtx, id: number): Promise<Response> {
  requireRole(ctx, "editor", "delete games");
  const { meta } = await ctx.db.prepare("DELETE FROM games WHERE id = ? AND pod_id = ?").bind(id, ctx.pod.id).run();
  if (meta.changes === 0) throw notFound("Game");
  return new Response(null, { status: 204 });
}
