import type { Deck } from "../../shared/types";
import { can } from "../../shared/types";
import type { PodCtx } from "../context";
import { checkDeckCommanders, checkUncheckedDecks, type CheckedCommanders } from "../deckColors";
import { POD_DECKS, POD_DECKS_INCLUDING_PLAYED } from "../deckSql";
import { HttpError, constraintKind, json, notFound, readJson } from "../http";
import { validatePodDeck } from "../validate";

/**
 * A pod's decks: its members' own decks (which they manage from Me) and the
 * decks of players with no account (which editors manage here).
 */

/** Looks up colors for any of these decks that haven't been checked, after responding. */
export function checkLater(ctx: { db: D1Database; defer: (work: Promise<unknown>) => void }, decks: { id: number; commanderStatus: string | null }[]) {
  const unchecked = decks.filter((d) => d.commanderStatus === null).map((d) => d.id);
  if (unchecked.length > 0) ctx.defer(checkUncheckedDecks(ctx.db, unchecked));
}

async function getDeck(ctx: PodCtx, id: number): Promise<Deck> {
  const deck = await ctx.db.prepare(`${POD_DECKS_INCLUDING_PLAYED} AND d.id = ?2`).bind(ctx.pod.id, id).first<Deck>();
  if (!deck) throw notFound("Deck");
  return deck;
}

/** Only editors change pod decks, and only for players with no account. */
function checkCanEdit(ctx: PodCtx, deck: Deck | null, action: string) {
  if (deck && deck.ownerUserId !== null) {
    throw new HttpError(
      403,
      deck.ownerUserId === ctx.user.id ? `${capital(action)} your decks from Me` : `Only ${deck.ownerName} can ${action} their decks`,
    );
  }
  if (!can.editPodDecks(ctx.role)) throw new HttpError(403, `Only the pod's editors can ${action} decks for players without an account`);
}

const capital = (s: string) => s[0]!.toUpperCase() + s.slice(1);

/** The deck's player must be in this pod and have no account. */
async function checkPlayer(ctx: PodCtx, playerId: number) {
  const player = await ctx.db
    .prepare("SELECT name, user_id AS userId FROM players WHERE id = ? AND pod_id = ?")
    .bind(playerId, ctx.pod.id)
    .first<{ name: string; userId: number | null }>();
  if (!player) throw new HttpError(400, "That player doesn't exist", "playerId");
  if (player.userId !== null) {
    throw new HttpError(400, `${player.name} has an account, so they add their own decks from Me`, "playerId");
  }
  return player;
}

export async function listDecks(ctx: PodCtx): Promise<Response> {
  const player = ctx.url.searchParams.get("playerId");
  if (player !== null && !/^\d+$/.test(player)) throw new HttpError(400, "playerId must be a player id", "playerId");
  const { results } = await (player !== null
    ? ctx.db
        .prepare(`SELECT * FROM (${POD_DECKS}) WHERE playerId = ?2 ORDER BY name COLLATE NOCASE`)
        .bind(ctx.pod.id, Number(player))
    : ctx.db.prepare(`SELECT * FROM (${POD_DECKS}) ORDER BY ownerName COLLATE NOCASE, name COLLATE NOCASE`).bind(ctx.pod.id)
  ).all<Deck>();
  checkLater(ctx, results);
  return json({ decks: results });
}

export async function showDeck(ctx: PodCtx, id: number): Promise<Response> {
  const deck = await getDeck(ctx, id);
  checkLater(ctx, [deck]);
  return json({ deck });
}

/** Turns constraint failures from a deck insert/update into readable errors. */
export function explainDeckError(err: unknown, ownerName: string, name: string): never {
  const kind = constraintKind(err);
  if (kind === "unique") {
    throw new HttpError(409, ownerName === "You" ? `You already have a deck called ${name}` : `${ownerName} already has a deck called ${name}`, "name");
  }
  throw err;
}

export async function createDeck(ctx: PodCtx): Promise<Response> {
  const input = validatePodDeck(await readJson(ctx.request));
  checkCanEdit(ctx, null, "add");
  const player = await checkPlayer(ctx, input.playerId);
  const checked = await checkDeckCommanders(input.commander, input.partnerCommander ?? null);
  let id: number;
  try {
    const row = await ctx.db
      .prepare(
        `INSERT INTO decks (owner_player_id, name, commander, partner_commander, source, url,
                            color_identity, commander_status, bracket, commander_checked_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now')) RETURNING id`,
      )
      .bind(input.playerId, ...deckValues(input, checked))
      .first<{ id: number }>();
    id = row!.id;
  } catch (err) {
    explainDeckError(err, player.name, input.name);
  }
  return json({ deck: await getDeck(ctx, id) }, { status: 201 });
}

export async function updateDeck(ctx: PodCtx, id: number): Promise<Response> {
  const input = validatePodDeck(await readJson(ctx.request));
  const existing = await getDeck(ctx, id);
  checkCanEdit(ctx, existing, "edit");
  const player = await checkPlayer(ctx, input.playerId);
  const checked = await recheck(existing, input);
  try {
    await ctx.db
      .prepare(
        `UPDATE decks SET owner_player_id = ?, name = ?, commander = ?, partner_commander = ?, source = ?, url = ?,
           color_identity = ?, commander_status = ?, bracket = ?, commander_checked_at = datetime('now')
         WHERE id = ?`,
      )
      .bind(input.playerId, ...deckValues(input, checked), id)
      .run();
  } catch (err) {
    explainDeckError(err, player.name, input.name);
  }
  return json({ deck: await getDeck(ctx, id) });
}

export async function deleteDeck(ctx: PodCtx, id: number): Promise<Response> {
  const deck = await getDeck(ctx, id);
  checkCanEdit(ctx, deck, "delete");
  await removeDeck(ctx.db, deck);
  return new Response(null, { status: 204 });
}

// ---------------------------------------------------------------- shared with your own decks

/** Unchanged commanders that already checked out don't need another lookup. */
export async function recheck(
  existing: Pick<Deck, "commander" | "partnerCommander" | "colorIdentity" | "commanderStatus">,
  input: { commander: string; partnerCommander?: string | null },
): Promise<CheckedCommanders> {
  const partner = input.partnerCommander ?? null;
  if (existing.commanderStatus === "ok" && existing.commander === input.commander && existing.partnerCommander === partner) {
    return { commander: existing.commander, partnerCommander: partner, colorIdentity: existing.colorIdentity, commanderStatus: "ok" };
  }
  return checkDeckCommanders(input.commander, partner);
}

/** name, commander, partner, source, url, colors, status, bracket: in that order. */
export function deckValues(
  input: { name: string; source: string; url?: string | null; bracket?: string | null },
  checked: CheckedCommanders,
): [string, string, string | null, string, string | null, string | null, string | null, string | null] {
  return [
    input.name,
    checked.commander,
    checked.partnerCommander,
    input.source,
    input.url ?? null,
    checked.colorIdentity,
    checked.commanderStatus,
    input.bracket ?? null,
  ];
}

/** Deletes a deck that hasn't been played. */
export async function removeDeck(db: D1Database, deck: Pick<Deck, "id" | "name">) {
  const games = await db.prepare("SELECT COUNT(*) AS n FROM game_players WHERE deck_id = ?").bind(deck.id).first<{ n: number }>();
  if (games!.n > 0) throw new HttpError(409, `${deck.name} has been played in games, so it can't be deleted`);
  try {
    await db.prepare("DELETE FROM decks WHERE id = ?").bind(deck.id).run();
  } catch (err) {
    if (constraintKind(err) === "foreign_key") throw new HttpError(409, `${deck.name} is in use, so it can't be deleted`);
    throw err;
  }
}

