import type { Player } from "../../shared/types";
import { HttpError, constraintKind, json, notFound, readJson } from "../http";
import { validatePlayer } from "../validate";

const SELECT_PLAYER = `
  SELECT p.id, p.name, (SELECT COUNT(*) FROM decks d WHERE d.owner_id = p.id) AS deckCount
  FROM players p`;

function duplicateName(name: string) {
  return new HttpError(409, `There's already a player called ${name}`, "name");
}

async function getPlayer(db: D1Database, id: number): Promise<Player> {
  const player = await db.prepare(`${SELECT_PLAYER} WHERE p.id = ?`).bind(id).first<Player>();
  if (!player) throw notFound("Player");
  return player;
}

export async function listPlayers(env: Env): Promise<Response> {
  const { results } = await env.DB.prepare(`${SELECT_PLAYER} ORDER BY p.name COLLATE NOCASE`).all<Player>();
  return json({ players: results });
}

export async function showPlayer(env: Env, id: number): Promise<Response> {
  return json({ player: await getPlayer(env.DB, id) });
}

export async function createPlayer(env: Env, request: Request): Promise<Response> {
  const input = validatePlayer(await readJson(request));
  try {
    const row = await env.DB.prepare("INSERT INTO players (name) VALUES (?) RETURNING id")
      .bind(input.name)
      .first<{ id: number }>();
    return json({ player: await getPlayer(env.DB, row!.id) }, { status: 201 });
  } catch (err) {
    if (constraintKind(err) === "unique") throw duplicateName(input.name);
    throw err;
  }
}

export async function updatePlayer(env: Env, id: number, request: Request): Promise<Response> {
  const input = validatePlayer(await readJson(request));
  try {
    const { meta } = await env.DB.prepare("UPDATE players SET name = ? WHERE id = ?").bind(input.name, id).run();
    if (meta.changes === 0) throw notFound("Player");
  } catch (err) {
    if (constraintKind(err) === "unique") throw duplicateName(input.name);
    throw err;
  }
  return json({ player: await getPlayer(env.DB, id) });
}

export async function deletePlayer(env: Env, id: number): Promise<Response> {
  const player = await getPlayer(env.DB, id);
  const games = await env.DB.prepare(
    "SELECT COUNT(DISTINCT game_id) AS n FROM game_players WHERE player_id = ? OR knocked_out_by_player_id = ?",
  )
    .bind(id, id)
    .first<{ n: number }>();
  if (games!.n > 0) {
    throw new HttpError(409, `${player.name} has played in games, so they can't be deleted`);
  }
  if (player.deckCount > 0) {
    throw new HttpError(409, `Delete ${player.name}'s decks first`);
  }
  try {
    await env.DB.prepare("DELETE FROM players WHERE id = ?").bind(id).run();
  } catch (err) {
    // A game or deck was added between the checks and the delete.
    if (constraintKind(err) === "foreign_key") {
      throw new HttpError(409, `${player.name} is in use, so they can't be deleted`);
    }
    throw err;
  }
  return new Response(null, { status: 204 });
}
