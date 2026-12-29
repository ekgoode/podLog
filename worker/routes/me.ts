import type { MeResponse, MyDeck, PodSummary } from "../../shared/types";
import { checkLater } from "./decks";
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

/** Decks owned by your player in each of your pods. */
export async function getMyDecks(ctx: Ctx): Promise<Response> {
  const { results } = await ctx.db
    .prepare(
      `SELECT d.id, d.owner_id AS ownerId, p.name AS ownerName, d.name, d.commander,
              d.partner_commander AS partnerCommander, d.source, d.url,
              d.color_identity AS colorIdentity, d.commander_status AS commanderStatus,
              p.pod_id AS podId, pods.name AS podName
       FROM decks d
       JOIN players p ON p.id = d.owner_id AND p.user_id = ?
       JOIN pod_members m ON m.pod_id = p.pod_id AND m.user_id = p.user_id
       JOIN pods ON pods.id = p.pod_id
       ORDER BY pods.name COLLATE NOCASE, pods.id, d.name COLLATE NOCASE`,
    )
    .bind(ctx.user.id)
    .all<MyDeck>();
  checkLater(ctx, results);
  return json({ decks: results });
}
