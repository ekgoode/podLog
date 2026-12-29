import { env } from "cloudflare:workers";

export async function addPlayer(name: string): Promise<number> {
  const row = await env.DB.prepare("INSERT INTO players (name) VALUES (?) RETURNING id")
    .bind(name)
    .first<{ id: number }>();
  return row!.id;
}

export async function addDeck(ownerId: number, name = "Deck", commander = "Atraxa, Praetors' Voice"): Promise<number> {
  const row = await env.DB.prepare(
    "INSERT INTO decks (owner_id, name, commander) VALUES (?, ?, ?) RETURNING id",
  )
    .bind(ownerId, name, commander)
    .first<{ id: number }>();
  return row!.id;
}

export async function addGame(playedOn = "2026-12-16"): Promise<number> {
  const row = await env.DB.prepare("INSERT INTO games (played_on) VALUES (?) RETURNING id")
    .bind(playedOn)
    .first<{ id: number }>();
  return row!.id;
}

export async function seat(gameId: number, playerId: number, deckId: number, seatNo: number): Promise<number> {
  const row = await env.DB.prepare(
    "INSERT INTO game_players (game_id, player_id, deck_id, seat) VALUES (?, ?, ?, ?) RETURNING id",
  )
    .bind(gameId, playerId, deckId, seatNo)
    .first<{ id: number }>();
  return row!.id;
}

/** Creates `count` players, each with one deck. */
export async function addPod(count: number, prefix = "P"): Promise<{ playerId: number; deckId: number }[]> {
  const pod = [];
  for (let i = 1; i <= count; i++) {
    const playerId = await addPlayer(`${prefix}${i}`);
    pod.push({ playerId, deckId: await addDeck(playerId) });
  }
  return pod;
}
