import { useSyncExternalStore } from "react";
import { isRetryableStatus } from "../shared/gameSaves";
import type { Game, GameInput } from "../shared/types";
import { ApiRequestError, api, errorMessage } from "./api";

/**
 * Game changes that haven't reached the server yet. A change made at the
 * table (a knock-out, the result) is kept here and on this device
 * (localStorage) until it's saved, and retried by itself: after a few
 * seconds, when the connection comes back, and when the app is opened again.
 * Saving a game replaces it whole, so only the latest input for each game
 * matters: a newer change replaces an unsent one.
 */

export type SaveState =
  /** Sending now, or about to. */
  | "saving"
  /** Couldn't reach podlog; will try again. */
  | "waiting"
  /** The sign-in ran out; saves after signing in again. */
  | "signed-out"
  /** The server refused it; it won't save without a change. */
  | "failed";

export interface UnsavedGame {
  podId: number;
  gameId: number;
  input: GameInput;
  state: SaveState;
  error: string | null;
}

interface Entry extends UnsavedGame {
  /** Goes up with every change, so a save that finishes knows whether there's a newer one. */
  version: number;
  attempts: number;
  sending: boolean;
  timer: ReturnType<typeof setTimeout> | undefined;
}

const STORAGE_KEY = "podlog.unsavedGames";
/** Seconds between attempts: quick at first, then every 30 seconds. */
const RETRY_DELAYS = [2, 5, 10, 20, 30];

const key = (podId: number, gameId: number) => `${podId}/${gameId}`;
const entries = new Map<string, Entry>();
/** The latest copy of each game from the server, for screens that can't load it. */
const known = new Map<string, Game>();
const listeners = new Set<() => void>();
let snapshot: UnsavedGame[] = [];

function emit() {
  snapshot = [...entries.values()].map(({ podId, gameId, input, state, error }) => ({ podId, gameId, input, state, error }));
  try {
    // With the game as last seen, so its screens work offline after a reload too.
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(snapshot.map(({ podId, gameId, input }) => ({ podId, gameId, input, game: known.get(key(podId, gameId)) ?? null }))),
    );
  } catch {
    // Storage full or blocked: the change is still kept while the app is open.
  }
  listeners.forEach((l) => l());
}

/** Remembers the game as the server last sent it. */
export function rememberGame(podId: number, game: Game) {
  if (known.get(key(podId, game.id)) === game) return;
  known.set(key(podId, game.id), game);
  emit();
}

export function knownGame(podId: number, gameId: number): Game | undefined {
  return known.get(key(podId, gameId));
}

/** Saves `input` as the game's new state, now and until it gets through. */
export function queueGameSave(podId: number, gameId: number, input: GameInput) {
  const k = key(podId, gameId);
  const e = entries.get(k);
  if (e) {
    e.input = input;
    e.version++;
    e.error = null;
    if (!e.sending) e.state = "saving";
  } else {
    entries.set(k, { podId, gameId, input, state: "saving", error: null, version: 1, attempts: 0, sending: false, timer: undefined });
  }
  emit();
  void send(k);
}

/** Drops an unsaved change (after the server refused it, or the person chose to). */
export function discardGameSave(podId: number, gameId: number) {
  const k = key(podId, gameId);
  const e = entries.get(k);
  if (!e) return;
  clearTimeout(e.timer);
  entries.delete(k);
  emit();
}

/** Tries every waiting change now. */
export function retryGameSaves() {
  for (const [k, e] of entries) if (e.state !== "failed") void send(k);
}

async function send(k: string) {
  const e = entries.get(k);
  if (!e || e.sending) return;
  clearTimeout(e.timer);
  e.timer = undefined;
  e.sending = true;
  e.state = "saving";
  emit();
  const version = e.version;
  try {
    const game = await api.updateGame(e.podId, e.gameId, e.input);
    rememberGame(e.podId, game);
    e.sending = false;
    if (e.version === version) entries.delete(k);
    else e.attempts = 0;
    emit();
    // A newer change came in while this one was on its way.
    if (entries.get(k) === e) void send(k);
  } catch (err) {
    e.sending = false;
    if (entries.get(k) !== e) return;
    if (e.version !== version) {
      // Changed in the meantime: send the newer one straight away.
      void send(k);
      return;
    }
    const status = err instanceof ApiRequestError ? err.status : 0;
    if (status === 401) {
      e.state = "signed-out";
    } else if (isRetryableStatus(status)) {
      e.state = "waiting";
      const delay = RETRY_DELAYS[Math.min(e.attempts, RETRY_DELAYS.length - 1)]! * 1000;
      e.attempts++;
      e.timer = setTimeout(() => void send(k), delay);
    } else {
      e.state = "failed";
      e.error = errorMessage(err);
    }
    emit();
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The unsaved change for one game right now (outside React). */
export function unsavedFor(podId: number, gameId: number): UnsavedGame | undefined {
  return snapshot.find((u) => u.podId === podId && u.gameId === gameId);
}

/** Every game change not saved yet. */
export function useUnsavedGames(): UnsavedGame[] {
  return useSyncExternalStore(subscribe, () => snapshot);
}

/** The unsaved change for one game, if any. */
export function useUnsavedGame(podId: number, gameId: number): UnsavedGame | undefined {
  return useUnsavedGames().find((u) => u.podId === podId && u.gameId === gameId);
}

/** The latest server copy of a game, updated whenever a save goes through. */
export function useKnownGame(podId: number, gameId: number): Game | undefined {
  useUnsavedGames();
  return known.get(key(podId, gameId));
}

// Pick up changes left from last time (the app was closed, or the page reloaded
// after signing in again), and try again when the connection or the app comes back.
function start() {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]") as { podId: number; gameId: number; input: GameInput; game: Game | null }[];
    for (const { game, ...s } of stored) {
      entries.set(key(s.podId, s.gameId), { ...s, state: "saving", error: null, version: 1, attempts: 0, sending: false, timer: undefined });
      if (game) known.set(key(s.podId, s.gameId), game);
    }
  } catch {
    // Nothing usable stored.
  }
  if (entries.size > 0) {
    emit();
    retryGameSaves();
  }
  window.addEventListener("online", retryGameSaves);
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && retryGameSaves());
}

if (typeof window !== "undefined") start();
