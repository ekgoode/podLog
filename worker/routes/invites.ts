import type { CreatedInvite, Invite, InvitePreview, Role } from "../../shared/types";
import { requireRole, type Ctx, type PodCtx } from "../context";
import { HttpError, json, readJson } from "../http";
import { randomToken, sha256Hex } from "../tokens";
import { validateInvite } from "../validate";

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

const SELECT_INVITE = `
  SELECT i.id, i.role, i.created_at AS createdAt, i.expires_at AS expiresAt, i.max_uses AS maxUses, i.uses,
         u.display_name AS createdBy,
         CASE WHEN i.revoked_at IS NOT NULL THEN 'revoked'
              WHEN i.expires_at <= ${NOW} THEN 'expired'
              WHEN i.max_uses IS NOT NULL AND i.uses >= i.max_uses THEN 'used_up'
              ELSE 'active' END AS state
  FROM pod_invites i LEFT JOIN users u ON u.id = i.created_by_user_id`;

const VALID = `i.revoked_at IS NULL AND i.expires_at > ${NOW} AND (i.max_uses IS NULL OR i.uses < i.max_uses)`;

/** Invite tokens are 32 random bytes, base64url: 43 characters. */
function checkToken(token: string) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new HttpError(404, "This invite link isn't valid");
}

export async function listInvites(ctx: PodCtx): Promise<Response> {
  requireRole(ctx, "owner", "see invite links");
  const { results } = await ctx.db
    .prepare(`${SELECT_INVITE} WHERE i.pod_id = ? ORDER BY i.created_at DESC LIMIT 50`)
    .bind(ctx.pod.id)
    .all<Invite>();
  return json({ invites: results });
}

export async function createInvite(ctx: PodCtx): Promise<Response> {
  requireRole(ctx, "owner", "invite people");
  const input = validateInvite(await readJson(ctx.request));
  const token = randomToken();
  const expiresAt = new Date(Date.now() + input.days * 24 * 60 * 60 * 1000).toISOString();
  const row = await ctx.db
    .prepare(
      `INSERT INTO pod_invites (pod_id, token_hash, role, created_by_user_id, expires_at, max_uses)
       VALUES (?, ?, ?, ?, ?, ?) RETURNING id`,
    )
    .bind(ctx.pod.id, await sha256Hex(token), input.role, ctx.user.id, expiresAt, input.maxUses)
    .first<{ id: number }>();
  const invite = await ctx.db.prepare(`${SELECT_INVITE} WHERE i.id = ?`).bind(row!.id).first<Invite>();
  const body: { invite: CreatedInvite } = { invite: { ...invite!, token } };
  return json(body, { status: 201 });
}

export async function revokeInvite(ctx: PodCtx, inviteId: number): Promise<Response> {
  requireRole(ctx, "owner", "cancel invite links");
  const { meta } = await ctx.db
    .prepare(`UPDATE pod_invites SET revoked_at = COALESCE(revoked_at, ${NOW}) WHERE id = ? AND pod_id = ?`)
    .bind(inviteId, ctx.pod.id)
    .run();
  if (meta.changes === 0) throw new HttpError(404, "Invite not found");
  return new Response(null, { status: 204 });
}

async function findInvite(ctx: Ctx, token: string) {
  checkToken(token);
  const invite = await ctx.db
    .prepare(
      `SELECT i.id, i.pod_id AS podId, p.name AS podName, i.role, u.display_name AS invitedBy,
              (SELECT m.role FROM pod_members m WHERE m.pod_id = i.pod_id AND m.user_id = ?) AS yourRole,
              (${VALID}) AS valid
       FROM pod_invites i
       JOIN pods p ON p.id = i.pod_id
       LEFT JOIN users u ON u.id = i.created_by_user_id
       WHERE i.token_hash = ?`,
    )
    .bind(ctx.user.id, await sha256Hex(token))
    .first<InvitePreview & { id: number; valid: number }>();
  // Members can always follow an old link back to their pod.
  if (!invite || (!invite.valid && invite.yourRole === null)) {
    throw new HttpError(404, "This invite link has expired or been cancelled. Ask for a new one.");
  }
  return invite;
}

export async function previewInvite(ctx: Ctx, token: string): Promise<Response> {
  const { podId, podName, role, invitedBy, yourRole } = await findInvite(ctx, token);
  const preview: InvitePreview = { podId, podName, role, invitedBy, yourRole };
  return json({ invite: preview });
}

export async function acceptInvite(ctx: Ctx, token: string): Promise<Response> {
  const invite = await findInvite(ctx, token);
  if (invite.yourRole === null) {
    // One transaction: join only if the invite is still usable, then count the use.
    // The CHECK on uses <= max_uses rolls both back if two people race for the last use.
    const [joined] = await ctx.db.batch([
      ctx.db
        .prepare(
          `INSERT INTO pod_members (pod_id, user_id, role)
           SELECT i.pod_id, ?, i.role FROM pod_invites i WHERE i.id = ? AND ${VALID}`,
        )
        .bind(ctx.user.id, invite.id),
      ctx.db
        .prepare(
          `UPDATE pod_invites SET uses = uses + 1
           WHERE id = ? AND EXISTS (SELECT 1 FROM pod_members WHERE pod_id = ? AND user_id = ?)`,
        )
        .bind(invite.id, invite.podId, ctx.user.id),
    ]);
    if (!joined || joined.meta.changes === 0) {
      throw new HttpError(410, "This invite link has just expired or run out. Ask for a new one.");
    }
  }
  const role: Role = invite.yourRole ?? invite.role;
  return json({ podId: invite.podId, role });
}
