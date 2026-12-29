import type {
  ApiError,
  AssignableRole,
  CreatedInvite,
  Deck,
  DeckInput,
  Game,
  GameInput,
  GameSummary,
  Invite,
  InviteInput,
  InvitePreview,
  Member,
  MeResponse,
  CommanderSuggestions,
  PodDeckInput,
  MyStats,
  PodStats,
  Player,
  PlayerInput,
  PodSummary,
  Role,
} from "../shared/types";

export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly field?: string,
  ) {
    super(message);
  }
}

/**
 * Local development only: which test account to act as. The Worker ignores
 * this header everywhere except ENVIRONMENT=development.
 */
export const DEV_USER_KEY = "podlog.devUser";

async function request<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (init.body !== undefined) headers["content-type"] = "application/json";
  const devUser = localStorage.getItem(DEV_USER_KEY);
  if (devUser) headers["x-podlog-dev-user"] = devUser;

  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: init.method ?? "GET",
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      cache: "no-store",
      // If the sign-in has run out, Access answers with a redirect to its
      // sign-in page. Don't follow it from here; the app asks you to sign in.
      redirect: "manual",
    });
  } catch {
    throw new ApiRequestError(0, "Can't reach podlog. Check your connection and try again.");
  }
  if (res.type === "opaqueredirect" || res.status === 401) {
    signedOutListeners.forEach((l) => l());
    throw new ApiRequestError(401, "You've been signed out. Sign in again to carry on.");
  }
  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => null)) as unknown;
  if (!res.ok) {
    const err = (data ?? {}) as Partial<ApiError>;
    throw new ApiRequestError(res.status, err.error ?? `Something went wrong (${res.status})`, err.field);
  }
  return data as T;
}

const signedOutListeners = new Set<() => void>();
/** Called whenever a request finds that the sign-in has run out. */
export function onSignedOut(listener: () => void): () => void {
  signedOutListeners.add(listener);
  return () => signedOutListeners.delete(listener);
}

const pod = (podId: number) => `/pods/${podId}`;

const fromQuery = (from: string | null) => (from ? `?from=${from}` : "");

export const api = {
  myStats: (from: string | null) => request<{ stats: MyStats }>(`/me/stats${fromQuery(from)}`).then((r) => r.stats),
  podStats: (podId: number, from: string | null) =>
    request<{ stats: PodStats }>(`${pod(podId)}/stats${fromQuery(from)}`).then((r) => r.stats),
  me: () => request<MeResponse>("/me"),
  commanders: (q: string, partner: boolean) =>
    request<CommanderSuggestions>(`/commanders?${new URLSearchParams({ q, ...(partner ? { partner: "1" } : {}) })}`),
  myDecks: () => request<{ decks: Deck[] }>("/me/decks").then((r) => r.decks),
  myDeck: (id: number) => request<{ deck: Deck }>(`/me/decks/${id}`).then((r) => r.deck),
  createMyDeck: (input: DeckInput) => request<{ deck: Deck }>("/me/decks", { method: "POST", body: input }).then((r) => r.deck),
  updateMyDeck: (id: number, input: DeckInput) =>
    request<{ deck: Deck }>(`/me/decks/${id}`, { method: "PUT", body: input }).then((r) => r.deck),
  deleteMyDeck: (id: number) => request<void>(`/me/decks/${id}`, { method: "DELETE" }),
  updateMe: (displayName: string) => request<MeResponse>("/me", { method: "PUT", body: { displayName } }),

  createPod: (name: string) =>
    request<{ pod: PodSummary }>("/pods", { method: "POST", body: { name } }).then((r) => r.pod),
  deletePod: (podId: number) => request<void>(pod(podId), { method: "DELETE" }),
  renamePod: (podId: number, name: string) =>
    request<{ pod: PodSummary }>(pod(podId), { method: "PUT", body: { name } }).then((r) => r.pod),
  claimPod: (code: string) =>
    request<{ pod: PodSummary }>("/claim", { method: "POST", body: { code } }).then((r) => r.pod),

  members: (podId: number) => request<{ members: Member[] }>(`${pod(podId)}/members`).then((r) => r.members),
  setRole: (podId: number, userId: number, role: AssignableRole) =>
    request<{ members: Member[] }>(`${pod(podId)}/members/${userId}`, { method: "PUT", body: { role } }).then((r) => r.members),
  removeMember: (podId: number, userId: number) => request<void>(`${pod(podId)}/members/${userId}`, { method: "DELETE" }),

  invites: (podId: number) => request<{ invites: Invite[] }>(`${pod(podId)}/invites`).then((r) => r.invites),
  createInvite: (podId: number, input: InviteInput) =>
    request<{ invite: CreatedInvite }>(`${pod(podId)}/invites`, { method: "POST", body: input }).then((r) => r.invite),
  revokeInvite: (podId: number, inviteId: number) =>
    request<void>(`${pod(podId)}/invites/${inviteId}`, { method: "DELETE" }),
  previewInvite: (token: string) =>
    request<{ invite: InvitePreview }>(`/invites/${encodeURIComponent(token)}`).then((r) => r.invite),
  acceptInvite: (token: string) =>
    request<{ podId: number; role: Role }>(`/invites/${encodeURIComponent(token)}/accept`, { method: "POST" }),

  players: (podId: number) => request<{ players: Player[] }>(`${pod(podId)}/players`).then((r) => r.players),
  player: (podId: number, id: number) =>
    request<{ player: Player }>(`${pod(podId)}/players/${id}`).then((r) => r.player),
  createPlayer: (podId: number, input: PlayerInput) =>
    request<{ player: Player }>(`${pod(podId)}/players`, { method: "POST", body: input }).then((r) => r.player),
  updatePlayer: (podId: number, id: number, input: PlayerInput) =>
    request<{ player: Player }>(`${pod(podId)}/players/${id}`, { method: "PUT", body: input }).then((r) => r.player),
  /** `withDecks`: also delete the player's decks (decks the pod keeps for a player without an account). */
  deletePlayer: (podId: number, id: number, withDecks = false) =>
    request<void>(`${pod(podId)}/players/${id}${withDecks ? "?withDecks=1" : ""}`, { method: "DELETE" }),
  linkMe: (podId: number, id: number) =>
    request<{ player: Player }>(`${pod(podId)}/players/${id}/link`, { method: "POST" }).then((r) => r.player),
  unlink: (podId: number, id: number) =>
    request<{ player: Player }>(`${pod(podId)}/players/${id}/link`, { method: "DELETE" }).then((r) => r.player),

  games: (podId: number) => request<{ games: GameSummary[] }>(`${pod(podId)}/games`).then((r) => r.games),
  game: (podId: number, id: number) => request<{ game: Game }>(`${pod(podId)}/games/${id}`).then((r) => r.game),
  createGame: (podId: number, input: GameInput) =>
    request<{ game: Game }>(`${pod(podId)}/games`, { method: "POST", body: input }).then((r) => r.game),
  updateGame: (podId: number, id: number, input: GameInput) =>
    request<{ game: Game }>(`${pod(podId)}/games/${id}`, { method: "PUT", body: input }).then((r) => r.game),
  deleteGame: (podId: number, id: number) => request<void>(`${pod(podId)}/games/${id}`, { method: "DELETE" }),

  /** Decks playable in a pod: its members' own decks, and decks of players without an account. */
  decks: (podId: number, playerId?: number) =>
    request<{ decks: Deck[] }>(`${pod(podId)}/decks${playerId === undefined ? "" : `?playerId=${playerId}`}`).then((r) => r.decks),
  deck: (podId: number, id: number) => request<{ deck: Deck }>(`${pod(podId)}/decks/${id}`).then((r) => r.deck),
  createDeck: (podId: number, input: PodDeckInput) =>
    request<{ deck: Deck }>(`${pod(podId)}/decks`, { method: "POST", body: input }).then((r) => r.deck),
  updateDeck: (podId: number, id: number, input: PodDeckInput) =>
    request<{ deck: Deck }>(`${pod(podId)}/decks/${id}`, { method: "PUT", body: input }).then((r) => r.deck),
  deleteDeck: (podId: number, id: number) => request<void>(`${pod(podId)}/decks/${id}`, { method: "DELETE" }),
};

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : "Something went wrong";
}

/** Where "Sign out" goes. Cloudflare Access handles this path itself. */
export const SIGN_OUT_URL = "/cdn-cgi/access/logout";
