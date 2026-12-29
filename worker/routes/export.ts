import { gameBracket, type Bracket } from "../../shared/types";
import type { PodCtx } from "../context";
import { csv, csvResponse } from "../csv";
import { POD_DECKS_INCLUDING_PLAYED } from "../deckSql";

const bracketLabel = (b: Bracket | null) => (b === "cedh" ? "cEDH" : b);

interface SeatRow {
  gameId: number;
  playedOn: string;
  status: string;
  result: string | null;
  winType: string | null;
  turns: number | null;
  notes: string | null;
  seat: number;
  playerName: string;
  deckName: string;
  commander: string;
  partnerCommander: string | null;
  colorIdentity: string | null;
  deckBracket: Bracket | null;
  deckOwnerName: string | null;
  deckBorrowed: number;
  won: number;
  knockedOutTurn: number | null;
  knockedOutBy: string | null;
}

/** Every game in the pod, one row per seat: enough to rebuild them all. */
export async function exportGames(ctx: PodCtx): Promise<Response> {
  const { results } = await ctx.db
    .prepare(
      `SELECT g.id AS gameId, g.played_on AS playedOn, g.status, g.result, g.win_type AS winType, g.turns, g.notes,
              gp.seat, p.name AS playerName, d.name AS deckName, d.commander,
              d.partner_commander AS partnerCommander, d.color_identity AS colorIdentity, d.bracket AS deckBracket,
              COALESCE(op.name, lp.name, u.display_name) AS deckOwnerName,
              NOT (d.owner_player_id IS gp.player_id OR (d.owner_user_id IS NOT NULL AND d.owner_user_id IS p.user_id))
                AS deckBorrowed,
              gp.won, gp.knocked_out_turn AS knockedOutTurn, ko.name AS knockedOutBy
       FROM games g
       JOIN game_players gp ON gp.game_id = g.id
       JOIN players p ON p.id = gp.player_id
       JOIN decks d ON d.id = gp.deck_id
       LEFT JOIN players ko ON ko.id = gp.knocked_out_by_player_id
       LEFT JOIN players op ON op.id = d.owner_player_id
       LEFT JOIN users u ON u.id = d.owner_user_id
       LEFT JOIN players lp ON lp.user_id = d.owner_user_id AND lp.pod_id = g.pod_id
       WHERE g.pod_id = ?
       ORDER BY g.played_on, g.id, gp.seat`,
    )
    .bind(ctx.pod.id)
    .all<SeatRow>();

  const byGame = new Map<number, SeatRow[]>();
  for (const r of results) byGame.set(r.gameId, [...(byGame.get(r.gameId) ?? []), r]);

  const rows = results.map((r) => {
    const seats = byGame.get(r.gameId)!;
    const winner = seats.find((s) => s.won === 1)?.playerName ?? null;
    return [
      r.gameId,
      r.playedOn,
      r.status === "finished" ? "finished" : "in progress",
      r.result === "win" ? "win" : r.result === "draw" ? "draw" : null,
      winner,
      r.winType,
      r.turns,
      bracketLabel(gameBracket(seats.map((s) => s.deckBracket))),
      r.notes,
      r.seat,
      r.playerName,
      r.deckName,
      r.commander,
      r.partnerCommander,
      r.colorIdentity === "" ? "colorless" : r.colorIdentity,
      bracketLabel(r.deckBracket),
      r.deckOwnerName,
      r.deckBorrowed === 1,
      r.won === 1,
      r.knockedOutTurn,
      r.knockedOutBy,
    ];
  });
  const header = [
    "Game", "Date", "Status", "Result", "Winner", "Win type", "Turns", "Game bracket", "Notes",
    "Seat", "Player", "Deck", "Commander", "Partner or background", "Colors", "Deck bracket",
    "Deck owner", "Borrowed", "Won", "Knocked out on turn", "Knocked out by",
  ];
  return csvResponse(csv(header, rows), ctx.pod.name, "games");
}

/** The pod's players and every deck it can see, with games and wins in this pod. */
export async function exportDecks(ctx: PodCtx): Promise<Response> {
  const [decks, players] = await ctx.db.batch([
    ctx.db
      .prepare(
        `SELECT pd.*,
                (SELECT COUNT(*) FROM game_players gp JOIN games g ON g.id = gp.game_id
                 WHERE gp.deck_id = pd.id AND g.pod_id = ?1 AND g.status = 'finished') AS games,
                (SELECT COUNT(*) FROM game_players gp JOIN games g ON g.id = gp.game_id
                 WHERE gp.deck_id = pd.id AND g.pod_id = ?1 AND gp.won = 1) AS wins
         FROM (${POD_DECKS_INCLUDING_PLAYED}) pd
         ORDER BY pd.ownerName COLLATE NOCASE, pd.name COLLATE NOCASE`,
      )
      .bind(ctx.pod.id),
    ctx.db
      .prepare(`SELECT id, name, user_id IS NOT NULL AS linked FROM players WHERE pod_id = ? ORDER BY name COLLATE NOCASE`)
      .bind(ctx.pod.id),
  ]);
  type DeckRow = {
    name: string; commander: string; partnerCommander: string | null; colorIdentity: string | null;
    bracket: Bracket | null; url: string | null; ownerUserId: number | null; playerId: number | null;
    ownerName: string | null; games: number; wins: number;
  };
  const deckRows = (decks?.results ?? []) as DeckRow[];
  const playerRows = (players?.results ?? []) as { id: number; name: string; linked: number }[];
  const withDecks = new Set(deckRows.map((d) => d.playerId));

  const rows = [
    ...deckRows.map((d) => [
      d.ownerName,
      d.ownerUserId !== null,
      d.name,
      d.commander,
      d.partnerCommander,
      d.colorIdentity === "" ? "colorless" : d.colorIdentity,
      bracketLabel(d.bracket),
      d.url,
      d.games,
      d.wins,
    ]),
    // Players without a deck still get a row, so the roster is complete.
    ...playerRows.filter((p) => !withDecks.has(p.id)).map((p) => [p.name, p.linked === 1, null, null, null, null, null, null, null, null]),
  ];
  const header = ["Player", "Has an account", "Deck", "Commander", "Partner or background", "Colors", "Bracket", "Link", "Games (finished)", "Wins"];
  return csvResponse(csv(header, rows), ctx.pod.name, "players-and-decks");
}
