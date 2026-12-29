import { LIMITS, type CommanderSuggestions } from "../../shared/types";
import type { Ctx } from "../context";
import { HttpError, json } from "../http";
import { suggestCommanders } from "../scryfall";

/** Need at least this many letters before searching. */
export const MIN_QUERY = 2;

/** GET /api/commanders?q=lath[&partner=1]: commanders to suggest while typing. */
export async function listCommanders(ctx: Ctx): Promise<Response> {
  const q = (ctx.url.searchParams.get("q") ?? "").trim();
  const partner = ctx.url.searchParams.get("partner") === "1";
  if (q.length > LIMITS.commander) throw new HttpError(400, "That's too long to search for", "q");
  if (q.length < MIN_QUERY) return json({ suggestions: [], available: true } satisfies CommanderSuggestions);
  const suggestions = await suggestCommanders(q, partner);
  return json({ suggestions: suggestions ?? [], available: suggestions !== null } satisfies CommanderSuggestions);
}
