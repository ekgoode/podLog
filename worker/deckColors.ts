import { combineColors, type CommanderStatus } from "../shared/types";
import { HttpError } from "./http";
import { checkCommander } from "./scryfall";

export interface CheckedCommanders {
  commander: string;
  partnerCommander: string | null;
  colorIdentity: string | null;
  commanderStatus: CommanderStatus;
}

/**
 * Checks a deck's commander names against Scryfall before saving.
 * Real commanders come back with their official spelling and the deck's
 * colors. Names that aren't commanders are refused with a field error. If
 * Scryfall can't be reached the names are kept as typed and checked later.
 */
export async function checkDeckCommanders(commander: string, partnerCommander: string | null): Promise<CheckedCommanders> {
  const [main, partner] = await Promise.all([
    checkCommander(commander, false),
    partnerCommander ? checkCommander(partnerCommander, true) : null,
  ]);
  if (main.status === "not_found") throw new HttpError(400, main.message, "commander");
  if (partner?.status === "not_found") throw new HttpError(400, partner.message, "partnerCommander");
  if (main.status === "ok" && partner?.status === "ok" && main.name === partner.name) {
    throw new HttpError(400, "The partner can't be the same card as the commander", "partnerCommander");
  }
  if (main.status === "unavailable" || partner?.status === "unavailable") {
    return { commander, partnerCommander, colorIdentity: null, commanderStatus: null };
  }
  return {
    commander: main.name,
    partnerCommander: partner?.name ?? null,
    colorIdentity: combineColors(main.colorIdentity, partner?.colorIdentity ?? ""),
    commanderStatus: "ok",
  };
}

/** Unchecked decks are looked up at most this often. */
const RETRY_AFTER = "-6 hours";
/** How many unchecked decks one request looks up, to go easy on Scryfall. */
const BATCH = 10;

/**
 * Looks up the commanders of unchecked decks among `deckIds` (older decks, or
 * ones saved while Scryfall was down) and stores what it finds. Names that
 * don't match are marked not_found and wait for someone to fix them.
 */
export async function checkUncheckedDecks(db: D1Database, deckIds: number[]): Promise<void> {
  if (deckIds.length === 0) return;
  const { results } = await db
    .prepare(
      `SELECT id, commander, partner_commander AS partnerCommander FROM decks
       WHERE id IN (SELECT value FROM json_each(?)) AND commander_status IS NULL
         AND (commander_checked_at IS NULL OR commander_checked_at < datetime('now', '${RETRY_AFTER}'))
       ORDER BY id LIMIT ${BATCH}`,
    )
    .bind(JSON.stringify(deckIds))
    .all<{ id: number; commander: string; partnerCommander: string | null }>();

  for (const deck of results) {
    let checked: CheckedCommanders | "not_found";
    try {
      checked = await checkDeckCommanders(deck.commander, deck.partnerCommander);
    } catch (err) {
      if (!(err instanceof HttpError)) throw err;
      checked = "not_found";
    }
    if (checked === "not_found") {
      await db
        .prepare("UPDATE decks SET commander_status = 'not_found', commander_checked_at = datetime('now') WHERE id = ? AND commander_status IS NULL")
        .bind(deck.id)
        .run();
    } else if (checked.commanderStatus === "ok") {
      // Only if nobody edited the deck meanwhile.
      await db
        .prepare(
          `UPDATE decks SET commander = ?, partner_commander = ?, color_identity = ?, commander_status = 'ok',
             commander_checked_at = datetime('now')
           WHERE id = ? AND commander_status IS NULL AND commander = ? AND partner_commander IS ?`,
        )
        .bind(checked.commander, checked.partnerCommander, checked.colorIdentity, deck.id, deck.commander, deck.partnerCommander)
        .run();
    } else {
      await db.prepare("UPDATE decks SET commander_checked_at = datetime('now') WHERE id = ?").bind(deck.id).run();
    }
  }
}
