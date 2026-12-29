import type { ApiError, Deck, DeckInput, Player, PlayerInput } from "../shared/types";

export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly field?: string,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: init.method ?? "GET",
      headers: init.body === undefined ? undefined : { "content-type": "application/json" },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      cache: "no-store",
    });
  } catch {
    throw new ApiRequestError(0, "Can't reach podlog. Check your connection and try again.");
  }
  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => null)) as unknown;
  if (!res.ok) {
    const err = (data ?? {}) as Partial<ApiError>;
    throw new ApiRequestError(res.status, err.error ?? `Something went wrong (${res.status})`, err.field);
  }
  return data as T;
}

export const api = {
  players: () => request<{ players: Player[] }>("/players").then((r) => r.players),
  player: (id: number) => request<{ player: Player }>(`/players/${id}`).then((r) => r.player),
  createPlayer: (input: PlayerInput) =>
    request<{ player: Player }>("/players", { method: "POST", body: input }).then((r) => r.player),
  updatePlayer: (id: number, input: PlayerInput) =>
    request<{ player: Player }>(`/players/${id}`, { method: "PUT", body: input }).then((r) => r.player),
  deletePlayer: (id: number) => request<void>(`/players/${id}`, { method: "DELETE" }),

  decks: (ownerId?: number) =>
    request<{ decks: Deck[] }>(ownerId === undefined ? "/decks" : `/decks?ownerId=${ownerId}`).then((r) => r.decks),
  deck: (id: number) => request<{ deck: Deck }>(`/decks/${id}`).then((r) => r.deck),
  createDeck: (input: DeckInput) =>
    request<{ deck: Deck }>("/decks", { method: "POST", body: input }).then((r) => r.deck),
  updateDeck: (id: number, input: DeckInput) =>
    request<{ deck: Deck }>(`/decks/${id}`, { method: "PUT", body: input }).then((r) => r.deck),
  deleteDeck: (id: number) => request<void>(`/decks/${id}`, { method: "DELETE" }),
};

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : "Something went wrong";
}
