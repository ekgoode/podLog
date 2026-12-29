import { atLeast, type Role, type User } from "../shared/types";
import { identify, type KeyFetcher } from "./auth";
import { HttpError } from "./http";

/** Everything a signed-in request handler needs. */
export interface Ctx {
  env: Env;
  db: D1Database;
  request: Request;
  url: URL;
  user: User;
  /** Runs work after the response is sent (ExecutionContext.waitUntil). */
  defer: (work: Promise<unknown>) => void;
}

/** A request about one pod the user belongs to. */
export interface PodCtx extends Ctx {
  pod: { id: number; name: string };
  role: Role;
  /** The user's own player in this pod, if linked. */
  playerId: number | null;
}

const SEEN_INTERVAL_MS = 24 * 60 * 60 * 1000;

function defaultDisplayName(email: string): string {
  const local = email.split("@")[0] ?? "";
  const words = local.replace(/[._+-]+/g, " ").trim();
  const name = words ? words.replace(/\b\w/g, (c) => c.toUpperCase()) : "Player";
  return name.slice(0, 40);
}

/** Finds the account for the signed-in email, creating it on first sign-in. */
export async function signedInUser(request: Request, env: Env, fetchKeys?: KeyFetcher): Promise<User> {
  const { email } = await identify(request, env, fetchKeys);
  const select = env.DB.prepare(
    "SELECT id, email, display_name AS displayName, last_seen_at AS lastSeenAt FROM users WHERE email = ?",
  ).bind(email);

  let row = await select.first<User & { lastSeenAt: string }>();
  if (!row) {
    await env.DB.prepare("INSERT INTO users (email, display_name) VALUES (?, ?) ON CONFLICT (email) DO NOTHING")
      .bind(email, defaultDisplayName(email))
      .run();
    row = await select.first<User & { lastSeenAt: string }>();
    if (!row) throw new Error("user row missing after insert");
  } else if (Date.now() - Date.parse(row.lastSeenAt) > SEEN_INTERVAL_MS) {
    await env.DB.prepare("UPDATE users SET last_seen_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?")
      .bind(row.id)
      .run();
  }
  return { id: row.id, email: row.email, displayName: row.displayName };
}

/**
 * Loads the user's membership of a pod. Pods you aren't in look exactly like
 * pods that don't exist (404), so ids can't be probed.
 */
export async function podAccess(ctx: Ctx, podId: number): Promise<PodCtx> {
  const row = await ctx.db
    .prepare(
      `SELECT p.id, p.name, m.role,
              (SELECT pl.id FROM players pl WHERE pl.pod_id = p.id AND pl.user_id = m.user_id) AS playerId
       FROM pods p JOIN pod_members m ON m.pod_id = p.id AND m.user_id = ?
       WHERE p.id = ?`,
    )
    .bind(ctx.user.id, podId)
    .first<{ id: number; name: string; role: Role; playerId: number | null }>();
  if (!row) throw new HttpError(404, "Pod not found");
  return { ...ctx, pod: { id: row.id, name: row.name }, role: row.role, playerId: row.playerId };
}

export function requireRole(ctx: PodCtx, needed: Role, action: string): void {
  if (!atLeast(ctx.role, needed)) {
    const who = needed === "owner" ? "the pod owner" : "editors and the owner";
    throw new HttpError(403, `Only ${who} can ${action}`);
  }
}
