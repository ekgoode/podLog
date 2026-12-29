import type { Deck } from "../../shared/types";
import type { Ctx } from "../context";
import { checkDeckCommanders } from "../deckColors";
import { DECK_COLUMNS } from "../deckSql";
import { json, notFound, readJson } from "../http";
import { validateDeck } from "../validate";
import { checkLater, deckValues, explainDeckError, recheck, removeDeck } from "./decks";

/** Your own decks: added once, played in all your pods. */

const SELECT_MINE = `
  SELECT ${DECK_COLUMNS}, NULL AS playerId, u.display_name AS ownerName
  FROM decks d JOIN users u ON u.id = d.owner_user_id
  WHERE d.owner_user_id = ?1`;

async function getMine(ctx: Ctx, id: number): Promise<Deck> {
  const deck = await ctx.db.prepare(`${SELECT_MINE} AND d.id = ?2`).bind(ctx.user.id, id).first<Deck>();
  if (!deck) throw notFound("Deck");
  return deck;
}

export async function listMyDecks(ctx: Ctx): Promise<Response> {
  const { results } = await ctx.db.prepare(`${SELECT_MINE} ORDER BY d.name COLLATE NOCASE`).bind(ctx.user.id).all<Deck>();
  checkLater(ctx, results);
  return json({ decks: results });
}

export async function showMyDeck(ctx: Ctx, id: number): Promise<Response> {
  const deck = await getMine(ctx, id);
  checkLater(ctx, [deck]);
  return json({ deck });
}

export async function createMyDeck(ctx: Ctx): Promise<Response> {
  const input = validateDeck(await readJson(ctx.request));
  const checked = await checkDeckCommanders(input.commander, input.partnerCommander ?? null);
  let id: number;
  try {
    const row = await ctx.db
      .prepare(
        `INSERT INTO decks (owner_user_id, name, commander, partner_commander, source, url,
                            color_identity, commander_status, bracket, commander_checked_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now')) RETURNING id`,
      )
      .bind(ctx.user.id, ...deckValues(input, checked))
      .first<{ id: number }>();
    id = row!.id;
  } catch (err) {
    explainDeckError(err, "You", input.name);
  }
  return json({ deck: await getMine(ctx, id) }, { status: 201 });
}

export async function updateMyDeck(ctx: Ctx, id: number): Promise<Response> {
  const input = validateDeck(await readJson(ctx.request));
  const existing = await getMine(ctx, id);
  const checked = await recheck(existing, input);
  try {
    await ctx.db
      .prepare(
        `UPDATE decks SET name = ?, commander = ?, partner_commander = ?, source = ?, url = ?,
           color_identity = ?, commander_status = ?, bracket = ?, commander_checked_at = datetime('now')
         WHERE id = ? AND owner_user_id = ?`,
      )
      .bind(...deckValues(input, checked), id, ctx.user.id)
      .run();
  } catch (err) {
    explainDeckError(err, "You", input.name);
  }
  return json({ deck: await getMine(ctx, id) });
}

export async function deleteMyDeck(ctx: Ctx, id: number): Promise<Response> {
  await removeDeck(ctx.db, await getMine(ctx, id));
  return new Response(null, { status: 204 });
}
