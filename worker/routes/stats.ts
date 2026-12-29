import {
  COLORS,
  gameBracket,
  type Bracket,
  type ColorCounts,
  type MonthStats,
  type MyStats,
  type Nemesis,
  type PodStats,
  type RecentGame,
  type Standing,
} from "../../shared/types";
import type { Ctx, PodCtx } from "../context";
import { HttpError, json } from "../http";

/**
 * Stats for the Data tab. Only finished games count. `?from=YYYY-MM-DD` limits
 * them to games played on or after that day (the app works it out from the
 * viewer's own date, so "this year" follows their time zone).
 */

function fromParam(url: URL): string | null {
  const from = url.searchParams.get("from");
  if (from === null || from === "") return null;
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(from) && !Number.isNaN(Date.parse(`${from}T00:00:00Z`));
  if (!valid) throw new HttpError(400, "from must be a date like 2026-01-31", "from");
  return from;
}

const emptyColors = (): ColorCounts => ({ W: 0, U: 0, B: 0, R: 0, G: 0, C: 0, unknown: 0 });

function addColors(counts: ColorCounts, identity: string | null) {
  if (identity === null) counts.unknown++;
  else if (identity === "") counts.C++;
  else for (const c of COLORS) if (identity.includes(c)) counts[c]++;
}

/** Every month from `first` to `last` (YYYY-MM), inclusive. */
function monthsBetween(first: string, last: string): string[] {
  const out: string[] = [];
  let [y, m] = first.split("-").map(Number) as [number, number];
  const [ly, lm] = last.split("-").map(Number) as [number, number];
  while (y < ly || (y === ly && m <= lm)) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    if (++m > 12) {
      m = 1;
      y++;
    }
  }
  return out;
}

interface MySeatRow {
  gameId: number;
  podId: number;
  podName: string;
  playedOn: string;
  result: "win" | "draw";
  won: number;
  knockedOutTurn: number | null;
  knockedOutById: number | null;
  knockedOutByName: string | null;
  knockedOutByUserId: number | null;
  knockedOutByUserName: string | null;
  deckId: number;
  deckName: string;
  deckOwnerName: string;
  colorIdentity: string | null;
  deckBrackets: string;
}

/** GET /api/me/stats: your games in every pod, as whichever player is linked to you there. */
export async function getMyStats(ctx: Ctx): Promise<Response> {
  const from = fromParam(ctx.url);
  const { results: rows } = await ctx.db
    .prepare(
      `SELECT g.id AS gameId, g.pod_id AS podId, pd.name AS podName, g.played_on AS playedOn,
              g.result, gp.won,
              gp.knocked_out_turn AS knockedOutTurn, gp.knocked_out_by_player_id AS knockedOutById,
              ko.name AS knockedOutByName, ko.user_id AS knockedOutByUserId, kou.display_name AS knockedOutByUserName,
              d.id AS deckId, d.name AS deckName, d.color_identity AS colorIdentity,
              COALESCE(op.name, du.display_name) AS deckOwnerName,
              (SELECT json_group_array(xd.bracket) FROM game_players x JOIN decks xd ON xd.id = x.deck_id
               WHERE x.game_id = g.id) AS deckBrackets
       FROM game_players gp
       JOIN players me ON me.id = gp.player_id AND me.user_id = ?1
       JOIN games g ON g.id = gp.game_id AND g.status = 'finished'
       JOIN pods pd ON pd.id = g.pod_id
       JOIN decks d ON d.id = gp.deck_id
       LEFT JOIN players ko ON ko.id = gp.knocked_out_by_player_id
       LEFT JOIN users kou ON kou.id = ko.user_id
       LEFT JOIN players op ON op.id = d.owner_player_id
       LEFT JOIN users du ON du.id = d.owner_user_id
       WHERE ?2 IS NULL OR g.played_on >= ?2
       ORDER BY g.played_on DESC, g.id DESC`,
    )
    .bind(ctx.user.id, from)
    .all<MySeatRow>();

  const recent: RecentGame[] = rows.slice(0, 10).map((r) => ({
    gameId: r.gameId,
    podId: r.podId,
    podName: r.podName,
    playedOn: r.playedOn,
    deckName: r.deckName,
    colorIdentity: r.colorIdentity,
    result: r.won ? "won" : r.result === "draw" ? "draw" : r.knockedOutTurn !== null ? "out" : "lost",
    knockedOutTurn: r.knockedOutTurn,
    knockedOutByName: r.knockedOutByName,
    bracket: gameBracket(JSON.parse(r.deckBrackets) as (Bracket | null)[]),
  }));

  const byMonth = new Map<string, MonthStats>();
  for (const r of rows) {
    const month = r.playedOn.slice(0, 7);
    let m = byMonth.get(month);
    if (!m) byMonth.set(month, (m = { month, games: 0, wins: 0, colors: emptyColors() }));
    m.games++;
    m.wins += r.won;
    addColors(m.colors, r.colorIdentity);
  }
  const months =
    rows.length === 0
      ? []
      : monthsBetween(rows[rows.length - 1]!.playedOn.slice(0, 7), rows[0]!.playedOn.slice(0, 7)).map(
          (month) => byMonth.get(month) ?? { month, games: 0, wins: 0, colors: emptyColors() },
        );

  // The same person across pods when they have an account; otherwise one player in one pod.
  const knockers = new Map<string, Nemesis & { latest: string }>();
  for (const r of rows) {
    if (r.knockedOutById === null) continue;
    const key = r.knockedOutByUserId !== null ? `u${r.knockedOutByUserId}` : `p${r.knockedOutById}`;
    let k = knockers.get(key);
    if (!k) {
      // Rows are newest first, so this is the name they go by most recently.
      const name = r.knockedOutByUserId !== null ? (r.knockedOutByName ?? r.knockedOutByUserName!) : r.knockedOutByName!;
      knockers.set(key, (k = { name, pods: [], knockouts: 0, latest: r.playedOn }));
    }
    k.knockouts++;
    if (!k.pods.some((p) => p.id === r.podId)) k.pods.push({ id: r.podId, name: r.podName });
  }
  const most = Math.max(0, ...[...knockers.values()].map((k) => k.knockouts));
  const nemeses: Nemesis[] = [...knockers.values()]
    .filter((k) => most > 0 && k.knockouts === most)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(({ name, pods, knockouts }) => ({ name, pods: pods.sort((a, b) => a.name.localeCompare(b.name)), knockouts }));

  const byColor = Object.fromEntries([...COLORS, "C"].map((c) => [c, { games: 0, wins: 0 }])) as MyStats["byColor"];
  const byIdentity = new Map<string, { colorIdentity: string; games: number; wins: number }>();
  const decks = new Map<number, Standing>();
  for (const r of rows) {
    if (r.colorIdentity !== null) {
      for (const c of r.colorIdentity === "" ? ["C" as const] : COLORS.filter((c) => r.colorIdentity!.includes(c))) {
        byColor[c].games++;
        byColor[c].wins += r.won;
      }
      let e = byIdentity.get(r.colorIdentity);
      if (!e) byIdentity.set(r.colorIdentity, (e = { colorIdentity: r.colorIdentity, games: 0, wins: 0 }));
      e.games++;
      e.wins += r.won;
    }
    let d = decks.get(r.deckId);
    if (!d) decks.set(r.deckId, (d = { id: r.deckId, name: r.deckName, detail: r.deckOwnerName, colorIdentity: r.colorIdentity, games: 0, wins: 0 }));
    d.games++;
    d.wins += r.won;
  }

  const stats: MyStats = {
    games: rows.length,
    wins: rows.reduce((n, r) => n + r.won, 0),
    draws: rows.filter((r) => r.result === "draw").length,
    recent,
    months,
    nemeses,
    byColor,
    byIdentity: [...byIdentity.values()],
    decks: [...decks.values()],
  };
  return json({ stats });
}

interface PodGameRow {
  id: number;
  playedOn: string;
  result: "win" | "draw";
  winType: string | null;
  turns: number | null;
}

interface PodSeatRow {
  gameId: number;
  won: number;
  playerId: number;
  playerName: string;
  deckId: number;
  deckName: string;
  commander: string;
  partnerCommander: string | null;
  colorIdentity: string | null;
  ownerName: string;
}

/** GET /api/pods/:podId/stats */
export async function getPodStats(ctx: PodCtx): Promise<Response> {
  const from = fromParam(ctx.url);
  const range = "g.pod_id = ?1 AND g.status = 'finished' AND (?2 IS NULL OR g.played_on >= ?2)";
  const [games, seats] = await ctx.db.batch<PodGameRow | PodSeatRow>([
    ctx.db
      .prepare(
        `SELECT g.id, g.played_on AS playedOn, g.result, g.win_type AS winType, g.turns
         FROM games g WHERE ${range} ORDER BY g.played_on, g.id`,
      )
      .bind(ctx.pod.id, from),
    ctx.db
      .prepare(
        `SELECT gp.game_id AS gameId, gp.won, p.id AS playerId, p.name AS playerName,
                d.id AS deckId, d.name AS deckName, d.commander, d.partner_commander AS partnerCommander,
                d.color_identity AS colorIdentity,
                COALESCE(op.name, lp.name, u.display_name) AS ownerName
         FROM game_players gp
         JOIN games g ON g.id = gp.game_id
         JOIN players p ON p.id = gp.player_id
         JOIN decks d ON d.id = gp.deck_id
         LEFT JOIN players op ON op.id = d.owner_player_id
         LEFT JOIN users u ON u.id = d.owner_user_id
         LEFT JOIN players lp ON lp.user_id = d.owner_user_id AND lp.pod_id = ?1
         WHERE ${range}`,
      )
      .bind(ctx.pod.id, from),
  ]);
  const gameRows = games!.results as PodGameRow[];
  const seatRows = seats!.results as PodSeatRow[];

  const tally = (map: Map<string | number, Standing>, key: string | number, make: () => Omit<Standing, "games" | "wins">, won: number) => {
    let s = map.get(key);
    if (!s) map.set(key, (s = { ...make(), games: 0, wins: 0 }));
    s.games++;
    s.wins += won;
  };
  const players = new Map<string | number, Standing>();
  const commanders = new Map<string | number, Standing>();
  for (const s of seatRows) {
    tally(players, s.playerId, () => ({ id: s.playerId, name: s.playerName }), s.won);
    const name = s.partnerCommander ? `${s.commander} & ${s.partnerCommander}` : s.commander;
    tally(commanders, name.toLowerCase(), () => ({ id: commanders.size + 1, name, colorIdentity: s.colorIdentity }), s.won);
  }

  const withTurns = gameRows.filter((g): g is PodGameRow & { turns: number } => g.turns !== null);
  const pick = (better: (a: number, b: number) => boolean) =>
    withTurns.reduce<PodGameRow & { turns: number } | null>((best, g) => (best === null || better(g.turns, best.turns) ? g : best), null);
  const longest = pick((a, b) => a > b);
  const shortest = pick((a, b) => a < b);

  const winTypes = new Map<string, number>();
  for (const g of gameRows) if (g.result === "win") winTypes.set(g.winType ?? "Not recorded", (winTypes.get(g.winType ?? "Not recorded") ?? 0) + 1);

  const perMonth = new Map<string, number>();
  for (const g of gameRows) perMonth.set(g.playedOn.slice(0, 7), (perMonth.get(g.playedOn.slice(0, 7)) ?? 0) + 1);

  const stats: PodStats = {
    games: gameRows.length,
    draws: gameRows.filter((g) => g.result === "draw").length,
    averageTurns: withTurns.length ? withTurns.reduce((n, g) => n + g.turns, 0) / withTurns.length : null,
    longest: longest && { gameId: longest.id, turns: longest.turns, playedOn: longest.playedOn },
    shortest: shortest && { gameId: shortest.id, turns: shortest.turns, playedOn: shortest.playedOn },
    winTypes: [...winTypes]
      .map(([name, games]) => ({ name, games }))
      // "Not recorded" goes last whatever its count.
      .sort((a, b) => Number(a.name === "Not recorded") - Number(b.name === "Not recorded") || b.games - a.games || a.name.localeCompare(b.name)),
    months:
      gameRows.length === 0
        ? []
        : monthsBetween(gameRows[0]!.playedOn.slice(0, 7), gameRows[gameRows.length - 1]!.playedOn.slice(0, 7)).map((month) => ({
            month,
            games: perMonth.get(month) ?? 0,
          })),
    players: [...players.values()],
    commanders: [...commanders.values()],
  };
  return json({ stats });
}
