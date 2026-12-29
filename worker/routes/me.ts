import type { MeResponse, PodSummary } from "../../shared/types";
import type { Ctx } from "../context";
import { json, readJson } from "../http";
import { validateDisplayName } from "../validate";

export async function listMyPods(ctx: Ctx): Promise<PodSummary[]> {
  const { results } = await ctx.db
    .prepare(
      `SELECT p.id, p.name, m.role, pl.id AS playerId, pl.name AS playerName,
              (SELECT COUNT(*) FROM pod_members x WHERE x.pod_id = p.id) AS memberCount
       FROM pod_members m
       JOIN pods p ON p.id = m.pod_id
       LEFT JOIN players pl ON pl.pod_id = p.id AND pl.user_id = m.user_id
       WHERE m.user_id = ?
       ORDER BY p.name COLLATE NOCASE, p.id`,
    )
    .bind(ctx.user.id)
    .all<PodSummary>();
  return results;
}

export async function getMe(ctx: Ctx): Promise<Response> {
  const body: MeResponse = { user: ctx.user, pods: await listMyPods(ctx) };
  return json(body);
}

export async function updateMe(ctx: Ctx): Promise<Response> {
  const displayName = validateDisplayName(await readJson(ctx.request));
  await ctx.db.prepare("UPDATE users SET display_name = ? WHERE id = ?").bind(displayName, ctx.user.id).run();
  const body: MeResponse = { user: { ...ctx.user, displayName }, pods: await listMyPods(ctx) };
  return json(body);
}
