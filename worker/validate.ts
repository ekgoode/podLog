import {
  DECK_SOURCES,
  LIMITS,
  detectDeckSource,
  type AssignableRole,
  type DeckInput,
  type DeckSource,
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

export function validateDeck(body: Record<string, unknown>): DeckInput & { source: DeckSource } {
  const ownerId = body.ownerId;
  if (typeof ownerId !== "number" || !Number.isSafeInteger(ownerId) || ownerId <= 0) {
    throw new HttpError(400, "Choose who owns this deck", "ownerId");
  }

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

  return { ownerId, name, commander, partnerCommander, source, url };
}

function label(source: Exclude<DeckSource, "manual">): string {
  return source === "archidekt" ? "Archidekt" : "Moxfield";
}
