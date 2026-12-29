import type { Deck, DeckInput } from "../../shared/types";
import { HttpError, constraintKind, json, notFound, readJson } from "../http";
import { validateDeck } from "../validate";

const SELECT_DECK = `
  SELECT d.id, d.owner_id AS ownerId, p.name AS ownerName, d.name, d.commander,
         d.partner_commander AS partnerCommander, d.source, d.url
  FROM decks d JOIN players p ON p.id = d.owner_id`;

async function getDeck(db: D1Database, id: number): Promise<Deck> {
  const deck = await db.prepare(`${SELECT_DECK} WHERE d.id = ?`).bind(id).first<Deck>();
  if (!deck) throw notFound("Deck");
  return deck;
}

/** Turns constraint failures from a deck insert/update into readable errors. */
async function explain(db: D1Database, err: unknown, input: DeckInput): Promise<never> {
  const kind = constraintKind(err);
  if (kind === "foreign_key") throw new HttpError(400, "That player doesn't exist", "ownerId");
  if (kind === "unique") {
    const owner = await db.prepare("SELECT name FROM players WHERE id = ?").bind(input.ownerId).first<{ name: string }>();
    throw new HttpError(409, `${owner?.name ?? "That player"} already has a deck called ${input.name}`, "name");
  }
  throw err;
}

export async function listDecks(env: Env, url: URL): Promise<Response> {
  const owner = url.searchParams.get("ownerId");
  if (owner !== null) {
    if (!/^\d+$/.test(owner)) throw new HttpError(400, "ownerId must be a player id", "ownerId");
    const { results } = await env.DB.prepare(`${SELECT_DECK} WHERE d.owner_id = ? ORDER BY d.name COLLATE NOCASE`)
      .bind(Number(owner))
      .all<Deck>();
    return json({ decks: results });
  }
  const { results } = await env.DB.prepare(
    `${SELECT_DECK} ORDER BY p.name COLLATE NOCASE, d.name COLLATE NOCASE`,
  ).all<Deck>();
  return json({ decks: results });
}

export async function showDeck(env: Env, id: number): Promise<Response> {
  return json({ deck: await getDeck(env.DB, id) });
}

export async function createDeck(env: Env, request: Request): Promise<Response> {
  const input = validateDeck(await readJson(request));
  let id: number;
  try {
    const row = await env.DB.prepare(
      `INSERT INTO decks (owner_id, name, commander, partner_commander, source, url)
       VALUES (?, ?, ?, ?, ?, ?) RETURNING id`,
    )
      .bind(input.ownerId, input.name, input.commander, input.partnerCommander ?? null, input.source, input.url ?? null)
      .first<{ id: number }>();
    id = row!.id;
  } catch (err) {
    return explain(env.DB, err, input);
  }
  return json({ deck: await getDeck(env.DB, id) }, { status: 201 });
}

export async function updateDeck(env: Env, id: number, request: Request): Promise<Response> {
  const input = validateDeck(await readJson(request));
  let changes: number;
  try {
    const { meta } = await env.DB.prepare(
      `UPDATE decks SET owner_id = ?, name = ?, commander = ?, partner_commander = ?, source = ?, url = ?
       WHERE id = ?`,
    )
      .bind(input.ownerId, input.name, input.commander, input.partnerCommander ?? null, input.source, input.url ?? null, id)
      .run();
    changes = meta.changes;
  } catch (err) {
    return explain(env.DB, err, input);
  }
  if (changes === 0) throw notFound("Deck");
  return json({ deck: await getDeck(env.DB, id) });
}

export async function deleteDeck(env: Env, id: number): Promise<Response> {
  const deck = await getDeck(env.DB, id);
  const games = await env.DB.prepare("SELECT COUNT(*) AS n FROM game_players WHERE deck_id = ?")
    .bind(id)
    .first<{ n: number }>();
  if (games!.n > 0) {
    throw new HttpError(409, `${deck.name} has been played in games, so it can't be deleted`);
  }
  try {
    await env.DB.prepare("DELETE FROM decks WHERE id = ?").bind(id).run();
  } catch (err) {
    if (constraintKind(err) === "foreign_key") {
      throw new HttpError(409, `${deck.name} is in use, so it can't be deleted`);
    }
    throw err;
  }
  return new Response(null, { status: 204 });
}
