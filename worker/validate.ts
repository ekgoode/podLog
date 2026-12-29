import {
  BRACKETS,
  type Bracket,
  DECK_SOURCES,
  LIMITS,
  detectDeckSource,
  type AssignableRole,
  MAX_SEATS,
  MIN_SEATS,
  type DeckInput,
  type PodDeckInput,
  type DeckSource,
  type GameInput,
  type SeatInput,
  type InviteInput,
  type PlayerInput,
} from "../shared/types";
import { HttpError } from "./http";

function text(body: Record<string, unknown>, field: string, label: string, max: number): string {
  const value = body[field];
  if (typeof value !== "string" || value.trim() === "") {
    throw new HttpError(400, `${label} is required`, field);
  }
  const trimmed = value.trim().replace(/\s+/g, " ");
  if (trimmed.length > max) throw new HttpError(400, `${label} must be ${max} characters or fewer`, field);
  return trimmed;
}

function optionalText(body: Record<string, unknown>, field: string, label: string, max: number): string | null {
  const value = body[field];
  if (value === undefined || value === null || (typeof value === "string" && value.trim() === "")) return null;
  return text(body, field, label, max);
}

export function validatePlayer(body: Record<string, unknown>): PlayerInput & { me: boolean } {
  return { name: text(body, "name", "Name", LIMITS.playerName), me: body.me === true };
}

export function validateDisplayName(body: Record<string, unknown>): string {
  return text(body, "displayName", "Your name", LIMITS.displayName);
}

export function validatePodName(body: Record<string, unknown>): string {
  return text(body, "name", "Pod name", LIMITS.podName);
}

export function validateAssignableRole(body: Record<string, unknown>): AssignableRole {
  const role = body.role;
  if (role === "editor" || role === "member") return role;
  if (role === "owner") throw new HttpError(400, "A pod has one owner, and that can't be changed here", "role");
  throw new HttpError(400, "Choose editor or member", "role");
}

export function validateInvite(body: Record<string, unknown>): InviteInput {
  const role = validateAssignableRole(body);
  const days = body.days ?? 7;
  if (typeof days !== "number" || !Number.isInteger(days) || days < 1 || days > 30) {
    throw new HttpError(400, "Links can last 1 to 30 days", "days");
  }
  const maxUses = body.maxUses ?? null;
  if (maxUses !== null && (typeof maxUses !== "number" || !Number.isInteger(maxUses) || maxUses < 1 || maxUses > 100)) {
    throw new HttpError(400, "Uses must be 1 to 100, or unlimited", "maxUses");
  }
  return { role, days, maxUses };
}

/** A deck for a player with no account, added in their pod. */
export function validatePodDeck(body: Record<string, unknown>): PodDeckInput & { source: DeckSource } {
  const playerId = body.playerId;
  if (typeof playerId !== "number" || !Number.isSafeInteger(playerId) || playerId <= 0) {
    throw new HttpError(400, "Choose whose deck this is", "playerId");
  }
  return { ...validateDeck(body), playerId };
}

export function validateDeck(body: Record<string, unknown>): DeckInput & { source: DeckSource } {
  const name = text(body, "name", "Deck name", LIMITS.deckName);
  const commander = text(body, "commander", "Commander", LIMITS.commander);
  const partnerCommander = optionalText(body, "partnerCommander", "Partner commander", LIMITS.commander);

  const url = optionalText(body, "url", "Deck link", LIMITS.url);
  if (url !== null) {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new HttpError(400, "Deck link must be a full web address", "url");
    }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      throw new HttpError(400, "Deck link must start with https://", "url");
    }
  }

  // The source defaults to whatever the link points at, or manual without one.
  const rawSource = body.source;
  let source: DeckSource;
  if (rawSource === undefined || rawSource === null || rawSource === "") {
    source = (url && detectDeckSource(url)) || "manual";
  } else if (typeof rawSource === "string" && (DECK_SOURCES as readonly string[]).includes(rawSource)) {
    source = rawSource as DeckSource;
  } else {
    throw new HttpError(400, "Source must be Archidekt, Moxfield or manual", "source");
  }

  if (source !== "manual") {
    if (!url) throw new HttpError(400, `Add the ${label(source)} link`, "url");
    if (detectDeckSource(url) !== source) {
      throw new HttpError(400, `That isn't a ${label(source)} link`, "url");
    }
  }

  const rawBracket = body.bracket;
  let bracket: Bracket | null = null;
  if (rawBracket !== undefined && rawBracket !== null && rawBracket !== "") {
    if (typeof rawBracket !== "string" || !(BRACKETS as readonly string[]).includes(rawBracket)) {
      throw new HttpError(400, "Bracket must be 1 to 5, or cEDH", "bracket");
    }
    bracket = rawBracket as Bracket;
  }

  return { name, commander, partnerCommander, source, url, bracket };
}

function label(source: Exclude<DeckSource, "manual">): string {
  return source === "archidekt" ? "Archidekt" : "Moxfield";
}

const MAX_TURNS = 999;

function positiveId(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : null;
}

function optionalTurn(value: unknown, field: string, label: string): number | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > MAX_TURNS) {
    throw new HttpError(400, `${label} must be a whole number from 1 to ${MAX_TURNS}`, field);
  }
  return value;
}

/** A real calendar date, YYYY-MM-DD, not in the future (with a day's grace for time zones). */
function playedOn(value: unknown): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new HttpError(400, "Choose the date the game was played", "playedOn");
  }
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new HttpError(400, "That isn't a real date", "playedOn");
  }
  if (date.getTime() > Date.now() + 36 * 60 * 60 * 1000) {
    throw new HttpError(400, "The game can't be in the future", "playedOn");
  }
  if (value < "1993-01-01") throw new HttpError(400, "That's before Magic existed", "playedOn");
  return value;
}

/**
 * Checks a whole game for internal consistency. Whether the players and decks
 * are in the pod is checked by the route, against the database.
 */
export function validateGame(body: Record<string, unknown>): Required<GameInput> & { seats: Required<SeatInput>[] } {
  const date = playedOn(body.playedOn);
  const turns = optionalTurn(body.turns, "turns", "Turns");

  if (!Array.isArray(body.seats) || body.seats.length < MIN_SEATS) {
    throw new HttpError(400, `A game needs at least ${MIN_SEATS} players`, "seats");
  }
  if (body.seats.length > MAX_SEATS) throw new HttpError(400, `A game can have at most ${MAX_SEATS} players`, "seats");

  const seats: Required<SeatInput>[] = body.seats.map((raw: unknown, i) => {
    const seat = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
    const playerId = positiveId(seat.playerId);
    if (!playerId) throw new HttpError(400, `Choose a player for seat ${i + 1}`, "seats");
    const deckId = positiveId(seat.deckId);
    if (!deckId) throw new HttpError(400, `Choose a deck for seat ${i + 1}`, "seats");
    const knockedOutTurn = optionalTurn(seat.knockedOutTurn, "seats", "Knock-out turn");
    const by = seat.knockedOutById;
    const knockedOutById = by === undefined || by === null ? null : positiveId(by);
    if (by !== undefined && by !== null && !knockedOutById) throw new HttpError(400, "Choose who knocked them out", "seats");
    return { playerId, deckId, knockedOutTurn, knockedOutById };
  });

  const ids = seats.map((s) => s.playerId);
  if (new Set(ids).size !== ids.length) throw new HttpError(400, "Each player can only sit once", "seats");
  for (const s of seats) {
    if (s.knockedOutById !== null) {
      if (s.knockedOutTurn === null) throw new HttpError(400, "Add the turn they were knocked out", "seats");
      if (s.knockedOutById === s.playerId) throw new HttpError(400, "Players can't knock themselves out. Leave who blank instead.", "seats");
      if (!ids.includes(s.knockedOutById)) throw new HttpError(400, "Whoever knocked them out has to be in the game", "seats");
    }
    if (turns !== null && s.knockedOutTurn !== null && s.knockedOutTurn > turns) {
      throw new HttpError(400, `A knock-out on turn ${s.knockedOutTurn} can't be after the game's last turn`, "turns");
    }
  }

  const rawResult = body.result ?? null;
  if (rawResult !== null && rawResult !== "win" && rawResult !== "draw") {
    throw new HttpError(400, "The result must be a win or a draw", "result");
  }
  const result = rawResult as GameInput["result"] & {};

  let winnerId: number | null = null;
  let winType: string | null = null;
  if (result === "win") {
    winnerId = positiveId(body.winnerId);
    if (!winnerId || !ids.includes(winnerId)) throw new HttpError(400, "Choose who won", "winnerId");
    if (seats.find((s) => s.playerId === winnerId)!.knockedOutTurn !== null) {
      throw new HttpError(400, "The winner can't have been knocked out", "winnerId");
    }
    winType = optionalText(body, "winType", "Win type", LIMITS.winType);
  }

  let notes: string | null = null;
  if (typeof body.notes === "string" && body.notes.trim() !== "") {
    notes = body.notes.trim().replace(/\r\n?/g, "\n");
    if (notes.length > LIMITS.notes) throw new HttpError(400, `Notes must be ${LIMITS.notes} characters or fewer`, "notes");
  } else if (body.notes !== undefined && body.notes !== null && typeof body.notes !== "string") {
    throw new HttpError(400, "Notes must be text", "notes");
  }

  return { playedOn: date, seats, result, winnerId, winType, turns, notes };
}
