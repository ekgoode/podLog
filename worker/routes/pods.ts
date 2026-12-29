import type { PodSummary } from "../../shared/types";
import { requireRole, type Ctx, type PodCtx } from "../context";
import { HttpError, constraintKind, json, readJson } from "../http";
import { normalizeClaimCode, sha256Hex } from "../tokens";
import { validatePodName } from "../validate";
import { listMyPods } from "./me";

async function summary(ctx: Ctx, podId: number): Promise<PodSummary> {
  const pod = (await listMyPods(ctx)).find((p) => p.id === podId);
  if (!pod) throw new HttpError(404, "Pod not found");
  return pod;
}

/** Anyone signed in can start a pod. They become its owner and its first player. */
export async function createPod(ctx: Ctx): Promise<Response> {
  const name = validatePodName(await readJson(ctx.request));
  const pod = await ctx.db
    .prepare("INSERT INTO pods (name, created_by_user_id) VALUES (?, ?) RETURNING id")
    .bind(name, ctx.user.id)
    .first<{ id: number }>();
  await ctx.db.batch([
    ctx.db.prepare("INSERT INTO pod_members (pod_id, user_id, role) VALUES (?, ?, 'owner')").bind(pod!.id, ctx.user.id),
    ctx.db.prepare("INSERT INTO players (pod_id, user_id, name) VALUES (?, ?, ?)").bind(pod!.id, ctx.user.id, ctx.user.displayName),
  ]);
  return json({ pod: await summary(ctx, pod!.id) }, { status: 201 });
}

export async function showPod(ctx: PodCtx): Promise<Response> {
  return json({ pod: await summary(ctx, ctx.pod.id) });
}

export async function renamePod(ctx: PodCtx): Promise<Response> {
  requireRole(ctx, "owner", "rename the pod");
  const name = validatePodName(await readJson(ctx.request));
  await ctx.db.prepare("UPDATE pods SET name = ? WHERE id = ?").bind(name, ctx.pod.id).run();
  return json({ pod: await summary(ctx, ctx.pod.id) });
}

/**
 * Takes ownership of a pod that has no owner (the data from before accounts
 * existed). The code is printed in the Workers Builds log on each deploy.
 */
export async function claimPod(ctx: Ctx): Promise<Response> {
  const body = await readJson(ctx.request);
  const code = typeof body.code === "string" ? normalizeClaimCode(body.code) : "";
  if (!code) throw new HttpError(400, "Enter the claim code", "code");

  const claim = await ctx.db
    .prepare(
      `SELECT c.pod_id AS podId FROM pod_claim_codes c
       WHERE c.code_hash = ? AND c.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         AND NOT EXISTS (SELECT 1 FROM pod_members m WHERE m.pod_id = c.pod_id AND m.role = 'owner')`,
    )
    .bind(await sha256Hex(code))
    .first<{ podId: number }>();
  if (!claim) throw new HttpError(400, "That code isn't valid. Check the latest build log for a new one.", "code");

  try {
    await ctx.db.batch([
      // If you were already in the pod, you're promoted to owner.
      ctx.db.prepare("DELETE FROM pod_members WHERE pod_id = ? AND user_id = ?").bind(claim.podId, ctx.user.id),
      ctx.db.prepare("INSERT INTO pod_members (pod_id, user_id, role) VALUES (?, ?, 'owner')").bind(claim.podId, ctx.user.id),
      ctx.db.prepare("DELETE FROM pod_claim_codes WHERE pod_id = ?").bind(claim.podId),
    ]);
  } catch (err) {
    // Someone else claimed it a moment ago.
    if (constraintKind(err) === "unique") throw new HttpError(409, "That pod already has an owner", "code");
    throw err;
  }
  return json({ pod: await summary(ctx, claim.podId) });
}

