import type { Member } from "../../shared/types";
import { requireRole, type PodCtx } from "../context";
import { HttpError, json, readJson } from "../http";
import { validateAssignableRole } from "../validate";

async function listMembers(ctx: PodCtx): Promise<Member[]> {
  const { results } = await ctx.db
    .prepare(
      `SELECT u.id AS userId, u.display_name AS displayName, u.email, m.role, m.joined_at AS joinedAt,
              pl.id AS playerId, pl.name AS playerName
       FROM pod_members m
       JOIN users u ON u.id = m.user_id
       LEFT JOIN players pl ON pl.pod_id = m.pod_id AND pl.user_id = m.user_id
       WHERE m.pod_id = ?
       ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'editor' THEN 1 ELSE 2 END, u.display_name COLLATE NOCASE`,
    )
    .bind(ctx.pod.id)
    .all<Member>();
  // Email addresses are only shown to the owner (and to yourself).
  return results.map((m) =>
    ctx.role === "owner" || m.userId === ctx.user.id ? m : { ...m, email: undefined },
  );
}

export async function getMembers(ctx: PodCtx): Promise<Response> {
  return json({ members: await listMembers(ctx) });
}

async function memberRole(ctx: PodCtx, userId: number) {
  const row = await ctx.db
    .prepare("SELECT role FROM pod_members WHERE pod_id = ? AND user_id = ?")
    .bind(ctx.pod.id, userId)
    .first<{ role: Member["role"] }>();
  if (!row) throw new HttpError(404, "Member not found");
  return row.role;
}

export async function setMemberRole(ctx: PodCtx, userId: number): Promise<Response> {
  requireRole(ctx, "owner", "change roles");
  const role = validateAssignableRole(await readJson(ctx.request));
  if ((await memberRole(ctx, userId)) === "owner") {
    throw new HttpError(400, "The owner's role can't be changed", "role");
  }
  await ctx.db
    .prepare("UPDATE pod_members SET role = ? WHERE pod_id = ? AND user_id = ?")
    .bind(role, ctx.pod.id, userId)
    .run();
  return json({ members: await listMembers(ctx) });
}

/** The owner can remove anyone else; anyone else can leave. */
export async function removeMember(ctx: PodCtx, userId: number): Promise<Response> {
  const self = userId === ctx.user.id;
  if (!self) requireRole(ctx, "owner", "remove people from the pod");
  if ((await memberRole(ctx, userId)) === "owner") {
    throw new HttpError(400, self ? "The owner can't leave their own pod" : "The owner can't be removed");
  }
  // Their player stays on the roster (with its games); it's just unlinked.
  await ctx.db.prepare("DELETE FROM pod_members WHERE pod_id = ? AND user_id = ?").bind(ctx.pod.id, userId).run();
  return new Response(null, { status: 204 });
}
