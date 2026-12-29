import { env } from "cloudflare:workers";

let testPodId: number | null = null;

/** Creates a user. */
export async function addUser(email: string, displayName = email.split("@")[0]!): Promise<number> {
  const row = await env.DB.prepare("INSERT INTO users (email, display_name) VALUES (?, ?) RETURNING id")
    .bind(email, displayName)
    .first<{ id: number }>();
  return row!.id;
}

/** Creates a pod, optionally with an owner. */
export async function addPod(name = "Test pod", ownerId?: number): Promise<number> {
  const row = await env.DB.prepare("INSERT INTO pods (name, created_by_user_id) VALUES (?, ?) RETURNING id")
    .bind(name, ownerId ?? null)
    .first<{ id: number }>();
  if (ownerId !== undefined) await addMember(row!.id, ownerId, "owner");
  return row!.id;
}

export async function addMember(podId: number, userId: number, role: "owner" | "editor" | "member") {
  await env.DB.prepare("INSERT INTO pod_members (pod_id, user_id, role) VALUES (?, ?, ?)").bind(podId, userId, role).run();
}

/** The pod that helpers use when none is given. Created on first use in each test. */
export async function defaultPod(): Promise<number> {
  if (testPodId !== null) {
    const exists = await env.DB.prepare("SELECT 1 FROM pods WHERE id = ?").bind(testPodId).first();
    if (exists) return testPodId;
  }
  testPodId = await addPod();
  return testPodId;
}

export async function addPlayer(name: string, podId?: number): Promise<number> {
  const row = await env.DB.prepare("INSERT INTO players (pod_id, name) VALUES (?, ?) RETURNING id")
    .bind(podId ?? (await defaultPod()), name)
    .first<{ id: number }>();
  return row!.id;
}

/**
 * Adds a deck for a player: to the player's account if they have one, or to
 * the player in their pod if not.
 */
export async function addDeck(playerId: number, name = "Deck", commander = "Atraxa, Praetors' Voice"): Promise<number> {
  const row = await env.DB.prepare(
    `INSERT INTO decks (owner_user_id, owner_player_id, name, commander)
     SELECT user_id, CASE WHEN user_id IS NULL THEN id END, ?, ? FROM players WHERE id = ? RETURNING id`,
  )
    .bind(name, commander, playerId)
    .first<{ id: number }>();
  return row!.id;
}

export async function addGame(playedOn = "2026-12-16", podId?: number): Promise<number> {
  const row = await env.DB.prepare("INSERT INTO games (pod_id, played_on) VALUES (?, ?) RETURNING id")
    .bind(podId ?? (await defaultPod()), playedOn)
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
export async function addRoster(count: number, prefix = "P", podId?: number): Promise<{ playerId: number; deckId: number }[]> {
  const roster = [];
  for (let i = 1; i <= count; i++) {
    const playerId = await addPlayer(`${prefix}${i}`, podId);
    roster.push({ playerId, deckId: await addDeck(playerId) });
  }
  return roster;
}
