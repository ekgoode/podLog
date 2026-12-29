// Shapes used by both the Worker API and the React app.

export const DECK_SOURCES = ["archidekt", "moxfield", "manual"] as const;
export type DeckSource = (typeof DECK_SOURCES)[number];

export const LIMITS = {
  displayName: 40,
  podName: 60,
  playerName: 40,
  deckName: 80,
  commander: 150,
  url: 500,
  winType: 40,
  notes: 1000,
} as const;

// ---------------------------------------------------------------- accounts and pods

export const ROLES = ["owner", "editor", "member"] as const;
export type Role = (typeof ROLES)[number];
/** Roles an invite or the owner can give. There's only ever one owner. */
export type AssignableRole = Exclude<Role, "owner">;

export const ROLE_LABELS: Record<Role, string> = { owner: "Owner", editor: "Editor", member: "Member" };
export const ROLE_DESCRIPTIONS: Record<Role, string> = {
  owner: "Runs the pod: invites people, sets roles, plus everything editors can do.",
  editor: "Adds and edits players and games for the whole pod, and decks for players without an account.",
  member: "Sees everything, and manages their own player.",
};

const RANK: Record<Role, number> = { member: 1, editor: 2, owner: 3 };
export function atLeast(role: Role, needed: Role): boolean {
  return RANK[role] >= RANK[needed];
}

/** What a role can do. The Worker enforces these; the app uses them to hide buttons. */
export const can = {
  /** Rename the pod, invite people, change roles, remove members. */
  managePod: (role: Role) => role === "owner",
  /** Add, rename and delete any player; link or unlink anyone. */
  editRoster: (role: Role) => atLeast(role, "editor"),
  /** Add, edit and delete decks of players with no account. Everyone manages their own decks from Me. */
  editPodDecks: (role: Role) => atLeast(role, "editor"),
  /** Log, track, edit and delete games. */
  editGames: (role: Role) => atLeast(role, "editor"),
};

export interface User {
  id: number;
  email: string;
  displayName: string;
}

export interface PodSummary {
  id: number;
  name: string;
  role: Role;
  /** Your player in this pod, if you've linked one. */
  playerId: number | null;
  playerName: string | null;
  memberCount: number;
}

export interface MeResponse {
  user: User;
  pods: PodSummary[];
}

export interface Member {
  userId: number;
  displayName: string;
  /** Only shown to the pod owner. */
  email?: string;
  role: Role;
  joinedAt: string;
  playerId: number | null;
  playerName: string | null;
}

export interface Invite {
  id: number;
  role: AssignableRole;
  createdAt: string;
  expiresAt: string;
  maxUses: number | null;
  uses: number;
  createdBy: string | null;
  /** active, or why it can't be used any more */
  state: "active" | "expired" | "used_up" | "revoked";
}

/** Returned once, when the invite is created. Only a hash of the token is stored. */
export interface CreatedInvite extends Invite {
  token: string;
}

export interface InviteInput {
  role: AssignableRole;
  /** 1 to 30 */
  days: number;
  /** null for any number of uses */
  maxUses: number | null;
}

export interface InvitePreview {
  podId: number;
  podName: string;
  role: AssignableRole;
  invitedBy: string | null;
  /** Set if you're already in the pod; accepting just takes you there. */
  yourRole: Role | null;
}

// ---------------------------------------------------------------- roster

export interface Player {
  id: number;
  name: string;
  deckCount: number;
  /**
   * Not in any game, and none of their decks played (even borrowed), so they
   * can be deleted (with their decks). Same rule as the delete itself.
   */
  deletable: boolean;
  /** The account linked to this player, if any. */
  userId: number | null;
  linkedName: string | null;
}

/**
 * A deck belongs to an account (you add it once and play it in all your pods)
 * or, for a player with no account, to that player in one pod.
 */
/** How strong a deck is: 1 to 5, or cEDH. */
export const BRACKETS = ["1", "2", "3", "4", "5", "cedh"] as const;
export type Bracket = (typeof BRACKETS)[number];

export function bracketLabel(bracket: Bracket): string {
  return bracket === "cedh" ? "cEDH" : `Bracket ${bracket}`;
}

/**
 * A game's bracket, from its decks' brackets (decks with none are left out):
 * the most common one. When several are equally common, their average rounded
 * down. cEDH counts as 6 for that.
 */
export function gameBracket(brackets: (Bracket | null)[]): Bracket | null {
  const counts = new Map<number, number>();
  for (const b of brackets) if (b !== null) {
    const n = b === "cedh" ? 6 : Number(b);
    counts.set(n, (counts.get(n) ?? 0) + 1);
  }
  if (counts.size === 0) return null;
  const most = Math.max(...counts.values());
  const modes = [...counts].filter(([, c]) => c === most).map(([n]) => n);
  const n = Math.floor(modes.reduce((a, b) => a + b, 0) / modes.length);
  return n >= 6 ? "cedh" : (String(n) as Bracket);
}

export interface Deck {
  id: number;
  name: string;
  commander: string;
  partnerCommander: string | null;
  source: DeckSource;
  url: string | null;
  /** Colors in WUBRG order ("WUG"); "" is colorless; null means not known yet. */
  colorIdentity: string | null;
  /** "ok": the commander names are real commanders. "not_found": they aren't. null: not checked yet. */
  commanderStatus: CommanderStatus;
  bracket: Bracket | null;
  /** The account the deck belongs to, or null for a deck of a player with no account. */
  ownerUserId: number | null;
  /**
   * The player in the pod being looked at whose deck this is: the owning
   * player, or the player linked to the owning account. null outside a pod, or
   * if the owner has no player in it.
   */
  playerId: number | null;
  /** The owner's name in the pod being looked at (their display name outside one). */
  ownerName: string;
}

export type CommanderStatus = "ok" | "not_found" | null;

/** Magic's five colors, in the order they're always written. */
export const COLORS = ["W", "U", "B", "R", "G"] as const;
export type Color = (typeof COLORS)[number];
export const COLOR_NAMES: Record<Color, string> = { W: "White", U: "Blue", B: "Black", R: "Red", G: "Green" };

/** Combines color identities into one string in WUBRG order. */
export function combineColors(...identities: (string | readonly string[])[]): string {
  const all = new Set(identities.flatMap((c) => [...c]));
  return COLORS.filter((c) => all.has(c)).join("");
}

/** A commander suggested while typing. */
export interface CommanderSuggestion {
  name: string;
  colorIdentity: string;
}

export interface CommanderSuggestions {
  suggestions: CommanderSuggestion[];
  /** False when the card database couldn't be reached. */
  available: boolean;
}

export interface PlayerInput {
  name: string;
  /** Link the new player to your own account. The only way members can add a player. */
  me?: boolean;
}

export interface DeckInput {
  name: string;
  commander: string;
  partnerCommander?: string | null;
  /** Leave out to have the server work it out from the link. */
  source?: DeckSource;
  url?: string | null;
  /** Leave out or null for none. */
  bracket?: Bracket | null;
}

/** A deck for a player with no account, added in their pod. */
export interface PodDeckInput extends DeckInput {
  playerId: number;
}

// ---------------------------------------------------------------- games

export const MIN_SEATS = 2;
export const MAX_SEATS = 6;

/** Suggested win types. Any short text is allowed. */
export const WIN_TYPES = [
  "Combat damage",
  "Commander damage",
  "Combo",
  "Alternate win",
  "Poison",
  "Mill",
  "Last one standing",
] as const;

export type GameStatus = "in_progress" | "finished";
export type GameResult = "win" | "draw";

export interface GameSeat {
  /** 1 to 6, in turn order. */
  seat: number;
  playerId: number;
  playerName: string;
  deckId: number;
  deckName: string;
  commander: string;
  partnerCommander: string | null;
  /** The deck's colors, as on Deck. */
  colorIdentity: string | null;
  /** Whose deck it is (the player's own name unless borrowed). */
  deckOwnerName: string;
  /** The deck belongs to someone else. */
  deckBorrowed: boolean;
  deckBracket: Bracket | null;
  knockedOutTurn: number | null;
  knockedOutById: number | null;
  won: boolean;
}

export interface Game {
  id: number;
  /** YYYY-MM-DD */
  playedOn: string;
  status: GameStatus;
  result: GameResult | null;
  winType: string | null;
  turns: number | null;
  notes: string | null;
  seats: GameSeat[];
  /** From the decks' brackets (gameBracket); null if none have one. */
  bracket: Bracket | null;
}

/** One line per game in the list. */
export interface GameSummary {
  id: number;
  playedOn: string;
  status: GameStatus;
  result: GameResult | null;
  winType: string | null;
  turns: number | null;
  winnerName: string | null;
  /** Player names in seat order. */
  playerNames: string[];
  bracket: Bracket | null;
}

export interface SeatInput {
  playerId: number;
  deckId: number;
  knockedOutTurn?: number | null;
  knockedOutById?: number | null;
}

/**
 * The whole game, in seat order. Saving replaces everything. Leave `result` null
 * for a game still being played.
 */
export interface GameInput {
  playedOn: string;
  seats: SeatInput[];
  result?: GameResult | null;
  /** Required when result is "win". Can't be knocked out. */
  winnerId?: number | null;
  winType?: string | null;
  turns?: number | null;
  notes?: string | null;
}

/** Turns a game back into the input that would save it unchanged. */
export function gameToInput(game: Game): GameInput {
  return {
    playedOn: game.playedOn,
    seats: game.seats.map((s) => ({
      playerId: s.playerId,
      deckId: s.deckId,
      knockedOutTurn: s.knockedOutTurn,
      knockedOutById: s.knockedOutById,
    })),
    result: game.result,
    winnerId: game.seats.find((s) => s.won)?.playerId ?? null,
    winType: game.winType,
    turns: game.turns,
    notes: game.notes,
  };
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

// ---------------------------------------------------------------- stats

/** Time ranges for the Data tab. */
export type StatsRange = "all" | "year" | "90d";

export const STATS_RANGES: { value: StatsRange; label: string }[] = [
  { value: "all", label: "All time" },
  { value: "year", label: "This year" },
  { value: "90d", label: "Last 90 days" },
];

/** The first day (YYYY-MM-DD) a range covers, from today's local date; null for all time. */
export function rangeStart(range: StatsRange, today: Date = new Date()): string | null {
  const ymd = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  if (range === "year") return `${today.getFullYear()}-01-01`;
  if (range === "90d") {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 89);
    return ymd(d);
  }
  return null;
}

/** Players, decks and commanders need this many games to be ranked. */
export const MIN_RANKED_GAMES = 3;

/** Games played with each color. A two-color deck counts for both; "C" is a colorless deck. */
export type ColorCounts = Record<Color | "C" | "unknown", number>;

export interface MonthStats {
  /** YYYY-MM */
  month: string;
  games: number;
  wins: number;
  colors: ColorCounts;
}

export interface RecentGame {
  gameId: number;
  podId: number;
  podName: string;
  playedOn: string;
  deckName: string;
  colorIdentity: string | null;
  result: "won" | "out" | "lost" | "draw";
  knockedOutTurn: number | null;
  knockedOutByName: string | null;
  bracket: Bracket | null;
}

/** Whoever knocked you out the most. One person even across pods, if they have an account. */
export interface Nemesis {
  name: string;
  pods: { id: number; name: string }[];
  knockouts: number;
}

export interface MyStats {
  games: number;
  wins: number;
  draws: number;
  /** Your last 10 games, newest first. */
  recent: RecentGame[];
  /** Oldest first, with no gaps from your first game in the range to your last. */
  months: MonthStats[];
  /** Everyone tied for the most knock-outs of you; empty if nobody knocked you out. */
  nemeses: Nemesis[];
  /** Games and wins with a deck that includes each color ("C": colorless decks). */
  byColor: Record<Color | "C", { games: number; wins: number }>;
  /** Games and wins by exact color identity ("BG"); colorless is "". Decks with unknown colors are left out. */
  byIdentity: { colorIdentity: string; games: number; wins: number }[];
  /** The decks you played (yours or borrowed). */
  decks: Standing[];
}

export interface Standing {
  id: number;
  name: string;
  /** For decks: whose deck it is. */
  detail?: string;
  colorIdentity?: string | null;
  games: number;
  wins: number;
}

export interface PodStats {
  games: number;
  draws: number;
  averageTurns: number | null;
  longest: { gameId: number; turns: number; playedOn: string } | null;
  shortest: { gameId: number; turns: number; playedOn: string } | null;
  /** How games were won, most common first. "Not recorded" when no win type was given. */
  winTypes: { name: string; games: number }[];
  /** Oldest first, with no gaps. */
  months: { month: string; games: number }[];
  players: Standing[];
  /** Keyed by commander and partner ("A & B"). */
  commanders: Standing[];
}

/** Wins over games, or null with no games. */
export function winRate(s: { games: number; wins: number }): number | null {
  return s.games > 0 ? s.wins / s.games : null;
}

/** Ranked first by win rate (enough games only), then the rest by games played. */
export function rankStandings<T extends { games: number; wins: number; name: string }>(list: T[]): { ranked: T[]; unranked: T[] } {
  const ranked = list
    .filter((s) => s.games >= MIN_RANKED_GAMES)
    .sort((a, b) => b.wins / b.games - a.wins / a.games || b.games - a.games || a.name.localeCompare(b.name));
  const unranked = list
    .filter((s) => s.games < MIN_RANKED_GAMES)
    .sort((a, b) => b.games - a.games || a.name.localeCompare(b.name));
  return { ranked, unranked };
}
