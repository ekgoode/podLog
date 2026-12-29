import { combineColors, type CommanderSuggestion } from "../shared/types";

/**
 * Card lookups on Scryfall (https://scryfall.com/docs/api), the free public
 * Magic card database. Only card names are ever sent.
 *
 * Scryfall asks for an identifying User-Agent, an Accept header, and no more
 * than about 10 requests a second, so answers are kept in memory for a while.
 * (The Cache API does nothing on workers.dev, so it isn't used.)
 */
export const SCRYFALL_API = "https://api.scryfall.com";
let base = SCRYFALL_API;

/**
 * Local development can point lookups at a stand-in server with the
 * SCRYFALL_API_URL var (e.g. `wrangler dev --var SCRYFALL_API_URL:http://...`).
 * Ignored everywhere else.
 */
export function configureScryfall(env: { ENVIRONMENT?: string; SCRYFALL_API_URL?: string }) {
  base = env.ENVIRONMENT === "development" && env.SCRYFALL_API_URL ? env.SCRYFALL_API_URL : SCRYFALL_API;
}
const HEADERS = { "user-agent": "podlog/1.0", accept: "application/json" };
const TIMEOUT_MS = 4000;
const CACHE_TTL_MS = 12 * 60 * 60 * 1000;
const CACHE_MAX = 500;

/** Cards that can lead a deck, and cards that can be a second commander. */
const COMMANDER_FILTER = "is:commander";
const PARTNER_FILTER = "(is:commander OR t:background)";

interface ScryfallCard {
  name: string;
  color_identity: string[];
}

/** null: Scryfall couldn't be reached or answered with an error. */
type Answer<T> = { found: true; value: T } | { found: false } | null;

const cache = new Map<string, { at: number; answer: Answer<unknown> }>();

/** For tests. */
export function clearScryfallCache() {
  cache.clear();
}

async function get<T>(path: string): Promise<Answer<T>> {
  const hit = cache.get(path);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.answer as Answer<T>;

  let answer: Answer<T>;
  try {
    const res = await fetch(`${base}${path}`, { headers: HEADERS, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (res.ok) answer = { found: true, value: (await res.json()) as T };
    else if (res.status === 404) answer = { found: false };
    else {
      console.warn("scryfall answered", res.status, path);
      answer = null;
    }
  } catch (err) {
    console.warn("scryfall unreachable", path, String(err));
    answer = null;
  }

  // Don't remember outages: try again next time.
  if (answer !== null) {
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
    cache.set(path, { at: Date.now(), answer });
  }
  return answer;
}

/** Scryfall search syntax can't escape quotes, and no card name has one. */
const quoted = (text: string) => `"${text.replace(/"/g, "").trim()}"`;

function searchPath(query: string): string {
  return `/cards/search?${new URLSearchParams({ q: `${query} game:paper`, order: "edhrec", unique: "cards" })}`;
}

const toSuggestion = (card: ScryfallCard): CommanderSuggestion => ({
  name: card.name,
  colorIdentity: combineColors(card.color_identity),
});

/**
 * Commanders whose names contain `text`, most popular first. `partner` widens
 * it to cards that can be a second commander (backgrounds too).
 * Returns null when Scryfall can't be reached.
 */
export async function suggestCommanders(text: string, partner: boolean, limit = 10): Promise<CommanderSuggestion[] | null> {
  const answer = await get<{ data: ScryfallCard[] }>(
    searchPath(`${partner ? PARTNER_FILTER : COMMANDER_FILTER} name:${quoted(text)}`),
  );
  if (answer === null) return null;
  return answer.found ? answer.value.data.slice(0, limit).map(toSuggestion) : [];
}

export type CommanderCheck =
  | { status: "ok"; name: string; colorIdentity: string }
  | { status: "not_found"; message: string }
  | { status: "unavailable" };

/** Checks that `name` is a real card that can be a commander (or second commander). */
export async function checkCommander(name: string, partner: boolean): Promise<CommanderCheck> {
  const exact = await get<{ data: ScryfallCard[] }>(
    searchPath(`${partner ? PARTNER_FILTER : COMMANDER_FILTER} !${quoted(name)}`),
  );
  if (exact === null) return { status: "unavailable" };
  if (exact.found && exact.value.data[0]) {
    const card = toSuggestion(exact.value.data[0]);
    return { status: "ok", name: card.name, colorIdentity: card.colorIdentity };
  }

  // Not a commander. Find out why, for a helpful message.
  const role = partner ? "a partner or background" : "a commander";
  const fuzzy = await get<ScryfallCard>(`/cards/named?${new URLSearchParams({ fuzzy: name })}`);
  if (fuzzy?.found) {
    const same = fuzzy.value.name.toLowerCase() === name.trim().toLowerCase();
    return {
      status: "not_found",
      message: same ? `${fuzzy.value.name} can't be ${role}` : `No ${partner ? "card" : "commander"} called "${name}". Did you mean ${fuzzy.value.name}?`,
    };
  }
  return { status: "not_found", message: `No ${partner ? "card" : "commander"} called "${name}". Pick one from the suggestions.` };
}
