import type { Player } from "../../shared/types";
import { can } from "../../shared/types";
import { requireRole, type PodCtx } from "../context";
import { HttpError, constraintKind, json, notFound, readJson } from "../http";
import { validatePlayer } from "../validate";

const SELECT_PLAYER = `
  SELECT p.id, p.name, p.user_id AS userId, u.display_name AS linkedName,
         (SELECT COUNT(*) FROM decks d
          WHERE d.owner_player_id = p.id OR (p.user_id IS NOT NULL AND d.owner_user_id = p.user_id)) AS deckCount,
         NOT EXISTS (SELECT 1 FROM game_players gp
                     WHERE gp.player_id = p.id OR gp.knocked_out_by_player_id = p.id
                        OR gp.deck_id IN (SELECT id FROM decks WHERE owner_player_id = p.id)) AS deletable
  FROM players p LEFT JOIN users u ON u.id = p.user_id`;

function duplicateName(name: string) {
  return new HttpError(409, `There's already a player called ${name}`, "name");
}

type PlayerRow = Omit<Player, "deletable"> & { deletable: number };
const toPlayer = (row: PlayerRow): Player => ({ ...row, deletable: row.deletable === 1 });

async function getPlayer(ctx: PodCtx, id: number): Promise<Player> {
  const row = await ctx.db
    .prepare(`${SELECT_PLAYER} WHERE p.id = ? AND p.pod_id = ?`)
    .bind(id, ctx.pod.id)
    .first<PlayerRow>();
  if (!row) throw notFound("Player");
  return toPlayer(row);
}

export async function listPlayers(ctx: PodCtx): Promise<Response> {
  const { results } = await ctx.db
    .prepare(`${SELECT_PLAYER} WHERE p.pod_id = ? ORDER BY p.name COLLATE NOCASE`)
    .bind(ctx.pod.id)
    .all<PlayerRow>();
  return json({ players: results.map(toPlayer) });
}

export async function showPlayer(ctx: PodCtx, id: number): Promise<Response> {
  return json({ player: await getPlayer(ctx, id) });
}

/** Editors add anyone. Members can only add themselves (me: true). */
export async function createPlayer(ctx: PodCtx): Promise<Response> {
  const input = validatePlayer(await readJson(ctx.request));
  if (!input.me) requireRole(ctx, "editor", "add other players");
  if (input.me && ctx.playerId !== null) {
    throw new HttpError(409, "You're already on this pod's roster");
  }
  let id: number;
  try {
    const row = await ctx.db
      .prepare("INSERT INTO players (pod_id, user_id, name) VALUES (?, ?, ?) RETURNING id")
      .bind(ctx.pod.id, input.me ? ctx.user.id : null, input.name)
      .first<{ id: number }>();
    id = row!.id;
  } catch (err) {
    if (constraintKind(err) === "unique") throw duplicateName(input.name);
    throw err;
  }
  return json({ player: await getPlayer(ctx, id) }, { status: 201 });
}

/** Editors rename anyone; members can rename their own player. */
export async function updatePlayer(ctx: PodCtx, id: number): Promise<Response> {
  const input = validatePlayer(await readJson(ctx.request));
  await getPlayer(ctx, id);
  if (!can.editRoster(ctx.role) && id !== ctx.playerId) {
    throw new HttpError(403, "Only editors and the owner can rename other players");
  }
  try {
    await ctx.db.prepare("UPDATE players SET name = ? WHERE id = ? AND pod_id = ?").bind(input.name, id, ctx.pod.id).run();
  } catch (err) {
    if (constraintKind(err) === "unique") throw duplicateName(input.name);
    throw err;
  }
  return json({ player: await getPlayer(ctx, id) });
}

/**
 * Deletes a player who hasn't played. Their decks (for a player without an
 * account) go with them, but only with `?withDecks=1`, so a deck is never
 * deleted without the person being told. An account's own decks stay with it.
 */
export async function deletePlayer(ctx: PodCtx, id: number): Promise<Response> {
  requireRole(ctx, "editor", "delete players");
  const player = await getPlayer(ctx, id);
  const games = await ctx.db
    .prepare("SELECT COUNT(DISTINCT game_id) AS n FROM game_players WHERE player_id = ? OR knocked_out_by_player_id = ?")
    .bind(id, id)
    .first<{ n: number }>();
  if (games!.n > 0) {
    throw new HttpError(409, `${player.name} has played in games, so they can't be deleted`);
  }
  const { results: decks } = await ctx.db
    .prepare(
      `SELECT d.name, EXISTS (SELECT 1 FROM game_players gp WHERE gp.deck_id = d.id) AS played
       FROM decks d WHERE d.owner_player_id = ? ORDER BY d.name COLLATE NOCASE`,
    )
    .bind(id)
    .all<{ name: string; played: number }>();
  const played = decks.find((d) => d.played);
  if (played) {
    throw new HttpError(409, `${player.name}'s deck ${played.name} has been played in games, so ${player.name} can't be deleted`);
  }
  if (decks.length > 0 && ctx.url.searchParams.get("withDecks") !== "1") {
    throw new HttpError(409, `${player.name} has decks. Delete them too, or keep ${player.name}.`);
  }
  try {
    // One transaction: the decks and the player go together or not at all.
    await ctx.db.batch([
      ctx.db.prepare("DELETE FROM decks WHERE owner_player_id = ? AND owner_player_id IN (SELECT id FROM players WHERE pod_id = ?)").bind(id, ctx.pod.id),
      ctx.db.prepare("DELETE FROM players WHERE id = ? AND pod_id = ?").bind(id, ctx.pod.id),
    ]);
  } catch (err) {
    // A game or deck was added between the checks and the delete.
    if (constraintKind(err) === "foreign_key") {
      throw new HttpError(409, `${player.name} is in use, so they can't be deleted`);
    }
    throw err;
  }
  return new Response(null, { status: 204 });
}

/** "This is me": link a player with no account to your own account. */
export async function linkMe(ctx: PodCtx, id: number): Promise<Response> {
  const player = await getPlayer(ctx, id);
  if (player.userId === ctx.user.id) return json({ player });
  if (player.userId !== null) throw new HttpError(409, `${player.name} is already linked to ${player.linkedName ?? "someone"}`);
  if (ctx.playerId !== null) throw new HttpError(409, "You're already linked to another player in this pod. Unlink that one first.");
  try {
    await ctx.db
      .prepare("UPDATE players SET user_id = ? WHERE id = ? AND pod_id = ? AND user_id IS NULL")
      .bind(ctx.user.id, id, ctx.pod.id)
      .run();
  } catch (err) {
    if (constraintKind(err) === "unique") throw new HttpError(409, "You're already linked to another player in this pod");
    throw err;
  }
  const linked = await getPlayer(ctx, id);
  if (linked.userId !== ctx.user.id) throw new HttpError(409, `${player.name} was just linked to someone else`);
  return json({ player: linked });
}

/** Unlink a player from its account: your own, or anyone's if you're an editor. */
export async function unlink(ctx: PodCtx, id: number): Promise<Response> {
  const player = await getPlayer(ctx, id);
  if (player.userId === null) return json({ player });
  if (player.userId !== ctx.user.id) requireRole(ctx, "editor", "unlink other people");
  await ctx.db.prepare("UPDATE players SET user_id = NULL WHERE id = ? AND pod_id = ?").bind(id, ctx.pod.id).run();
  return json({ player: await getPlayer(ctx, id) });
}
