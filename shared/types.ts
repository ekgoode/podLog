// Shapes used by both the Worker API and the React app.

export const DECK_SOURCES = ["archidekt", "moxfield", "manual"] as const;
export type DeckSource = (typeof DECK_SOURCES)[number];

export const LIMITS = {
  playerName: 40,
  deckName: 80,
  commander: 150,
  url: 500,
} as const;

export interface Player {
  id: number;
  name: string;
  deckCount: number;
}

export interface Deck {
  id: number;
  ownerId: number;
  ownerName: string;
  name: string;
  commander: string;
  partnerCommander: string | null;
  source: DeckSource;
  url: string | null;
}

export interface PlayerInput {
  name: string;
}

export interface DeckInput {
  ownerId: number;
  name: string;
  commander: string;
  partnerCommander?: string | null;
  /** Leave out to have the server work it out from the link. */
  source?: DeckSource;
  url?: string | null;
}

/** Error body for every non-2xx API response. */
export interface ApiError {
  error: string;
  /** Which input field the error is about, when there is one. */
  field?: string;
}

/**
 * Works out where a deck list lives from its URL, so the form can fill in the
 * source for you. Returns null for anything that isn't Archidekt or Moxfield.
 */
export function detectDeckSource(url: string): Exclude<DeckSource, "manual"> | null {
  let host: string;
  try {
    host = new URL(url.trim()).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (host === "archidekt.com" || host.endsWith(".archidekt.com")) return "archidekt";
  if (host === "moxfield.com" || host.endsWith(".moxfield.com")) return "moxfield";
  return null;
}
