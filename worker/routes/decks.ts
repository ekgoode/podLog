import type { Deck, DeckInput } from "../../shared/types";
import { can } from "../../shared/types";
import type { PodCtx } from "../context";
import { checkDeckCommanders, checkUncheckedDecks, type CheckedCommanders } from "../deckColors";
import { HttpError, constraintKind, json, notFound, readJson } from "../http";
import { validateDeck } from "../validate";

const SELECT_DECK = `
  SELECT d.id, d.owner_id AS ownerId, p.name AS ownerName, d.name, d.commander,
         d.partner_commander AS partnerCommander, d.source, d.url,
         d.color_identity AS colorIdentity, d.commander_status AS commanderStatus
  FROM decks d JOIN players p ON p.id = d.owner_id`;

/** Looks up colors for any of these decks that haven't been checked, after responding. */
export function checkLater(ctx: { db: D1Database; defer: (work: Promise<unknown>) => void }, decks: { id: number; commanderStatus: string | null }[]) {
  const unchecked = decks.filter((d) => d.commanderStatus === null).map((d) => d.id);
  if (unchecked.length > 0) ctx.defer(checkUncheckedDecks(ctx.db, unchecked));
}

async function getDeck(ctx: PodCtx, id: number): Promise<Deck> {
  const deck = await ctx.db
    .prepare(`${SELECT_DECK} WHERE d.id = ? AND p.pod_id = ?`)
    .bind(id, ctx.pod.id)
    .first<Deck>();
  if (!deck) throw notFound("Deck");
  return deck;
}

/** Editors manage every deck; members manage their own player's decks. */
function checkCanEdit(ctx: PodCtx, ownerId: number, action: string) {
  if (can.editAllDecks(ctx.role) || ownerId === ctx.playerId) return;
  throw new HttpError(
    403,
    ctx.playerId === null
      ? `Link yourself to a player to ${action} your own decks`
      : `You can only ${action} your own decks`,
    "ownerId",
  );
}

/** The owner must be a player in this pod. */
async function checkOwner(ctx: PodCtx, ownerId: number) {
  const owner = await ctx.db
    .prepare("SELECT 1 FROM players WHERE id = ? AND pod_id = ?")
    .bind(ownerId, ctx.pod.id)
    .first();
  if (!owner) throw new HttpError(400, "That player doesn't exist", "ownerId");
}

/** Turns constraint failures from a deck insert/update into readable errors. */
async function explain(ctx: PodCtx, err: unknown, input: DeckInput): Promise<never> {
  const kind = constraintKind(err);
  if (kind === "foreign_key") throw new HttpError(400, "That player doesn't exist", "ownerId");
  if (kind === "unique") {
    const owner = await ctx.db.prepare("SELECT name FROM players WHERE id = ?").bind(input.ownerId).first<{ name: string }>();
    throw new HttpError(409, `${owner?.name ?? "That player"} already has a deck called ${input.name}`, "name");
  }
  throw err;
}

export async function listDecks(ctx: PodCtx): Promise<Response> {
  const owner = ctx.url.searchParams.get("ownerId");
  if (owner !== null) {
    if (!/^\d+$/.test(owner)) throw new HttpError(400, "ownerId must be a player id", "ownerId");
    const { results } = await ctx.db
      .prepare(`${SELECT_DECK} WHERE p.pod_id = ? AND d.owner_id = ? ORDER BY d.name COLLATE NOCASE`)
      .bind(ctx.pod.id, Number(owner))
      .all<Deck>();
    checkLater(ctx, results);
    return json({ decks: results });
  }
  const { results } = await ctx.db
    .prepare(`${SELECT_DECK} WHERE p.pod_id = ? ORDER BY p.name COLLATE NOCASE, d.name COLLATE NOCASE`)
    .bind(ctx.pod.id)
    .all<Deck>();
  checkLater(ctx, results);
  return json({ decks: results });
}

export async function showDeck(ctx: PodCtx, id: number): Promise<Response> {
  const deck = await getDeck(ctx, id);
  checkLater(ctx, [deck]);
  return json({ deck });
}

export async function createDeck(ctx: PodCtx): Promise<Response> {
  const input = validateDeck(await readJson(ctx.request));
  checkCanEdit(ctx, input.ownerId, "add");
  await checkOwner(ctx, input.ownerId);
  const checked = await checkDeckCommanders(input.commander, input.partnerCommander ?? null);
  let id: number;
  try {
    const row = await ctx.db
      .prepare(
        `INSERT INTO decks (owner_id, name, commander, partner_commander, source, url,
                            color_identity, commander_status, commander_checked_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now')) RETURNING id`,
      )
      .bind(input.ownerId, input.name, ...commanderValues(checked), input.source, input.url ?? null, checked.colorIdentity, checked.commanderStatus)
      .first<{ id: number }>();
    id = row!.id;
  } catch (err) {
    return explain(ctx, err, input);
  }
  return json({ deck: await getDeck(ctx, id) }, { status: 201 });
}

export async function updateDeck(ctx: PodCtx, id: number): Promise<Response> {
  const input = validateDeck(await readJson(ctx.request));
  const existing = await getDeck(ctx, id);
  checkCanEdit(ctx, existing.ownerId, "edit");
  // Members can't hand their deck to someone else.
  checkCanEdit(ctx, input.ownerId, "edit");
  await checkOwner(ctx, input.ownerId);
  // Unchanged commanders that already checked out don't need another lookup.
  const partner = input.partnerCommander ?? null;
  const checked: CheckedCommanders =
    existing.commanderStatus === "ok" && existing.commander === input.commander && existing.partnerCommander === partner
      ? { commander: existing.commander, partnerCommander: partner, colorIdentity: existing.colorIdentity, commanderStatus: "ok" }
      : await checkDeckCommanders(input.commander, partner);
  try {
    await ctx.db
      .prepare(
        `UPDATE decks SET owner_id = ?, name = ?, commander = ?, partner_commander = ?, source = ?, url = ?,
           color_identity = ?, commander_status = ?, commander_checked_at = datetime('now')
         WHERE id = ?`,
      )
      .bind(input.ownerId, input.name, ...commanderValues(checked), input.source, input.url ?? null, checked.colorIdentity, checked.commanderStatus, id)
      .run();
  } catch (err) {
    return explain(ctx, err, input);
  }
  return json({ deck: await getDeck(ctx, id) });
}

function commanderValues(checked: CheckedCommanders): [string, string | null] {
  return [checked.commander, checked.partnerCommander];
}

export async function deleteDeck(ctx: PodCtx, id: number): Promise<Response> {
  const deck = await getDeck(ctx, id);
  checkCanEdit(ctx, deck.ownerId, "delete");
  const games = await ctx.db
    .prepare("SELECT COUNT(*) AS n FROM game_players WHERE deck_id = ?")
    .bind(id)
    .first<{ n: number }>();
  if (games!.n > 0) {
    throw new HttpError(409, `${deck.name} has been played in games, so it can't be deleted`);
  }
  try {
    await ctx.db.prepare("DELETE FROM decks WHERE id = ?").bind(id).run();
  } catch (err) {
    if (constraintKind(err) === "foreign_key") {
      throw new HttpError(409, `${deck.name} is in use, so it can't be deleted`);
    }
    throw err;
  }
  return new Response(null, { status: 204 });
}
