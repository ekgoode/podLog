import { podAccess, signedInUser, type Ctx, type PodCtx } from "./context";
import { HttpError, json, parseId } from "./http";
import { createDeck, deleteDeck, listDecks, showDeck, updateDeck } from "./routes/decks";
import { exportDecks, exportGames } from "./routes/export";
import { createGame, deleteGame, listGames, showGame, updateGame } from "./routes/games";
import { acceptInvite, createInvite, listInvites, previewInvite, revokeInvite } from "./routes/invites";
import { getMe, updateMe } from "./routes/me";
import { createMyDeck, deleteMyDeck, listMyDecks, showMyDeck, updateMyDeck } from "./routes/myDecks";
import { listCommanders } from "./routes/commanders";
import { configureScryfall } from "./scryfall";
import { getMembers, removeMember, setMemberRole } from "./routes/members";
import { claimPod, createPod, deletePod, renamePod, showPod } from "./routes/pods";
import { createPlayer, deletePlayer, linkMe, listPlayers, showPlayer, unlink, updatePlayer } from "./routes/players";
import { getMyStats, getPodStats } from "./routes/stats";
import { getStatus } from "./routes/status";

type Params = Record<string, string>;
type Handler =
  | { auth: "none"; run: (env: Env) => Promise<Response> }
  | { auth: "user"; run: (ctx: Ctx, params: Params) => Promise<Response> }
  | { auth: "pod"; run: (ctx: PodCtx, params: Params) => Promise<Response> };

const open = (run: (env: Env) => Promise<Response>): Handler => ({ auth: "none", run });
const user = (run: (ctx: Ctx, params: Params) => Promise<Response>): Handler => ({ auth: "user", run });
const pod = (run: (ctx: PodCtx, params: Params) => Promise<Response>): Handler => ({ auth: "pod", run });

const id = (params: Params, key: string, what: string) => parseId(params[key], what);

/**
 * Every API route. ":name" matches one path segment. Every route except
 * status needs a signed-in user; "pod" routes also need membership of :podId.
 */
const ROUTES: [pattern: string, handlers: Record<string, Handler>][] = [
  ["status", { GET: open(getStatus) }],
  ["me", { GET: user(getMe), PUT: user(updateMe) }],
  ["me/decks", { GET: user(listMyDecks), POST: user(createMyDeck) }],
  [
    "me/decks/:deckId",
    {
      GET: user((c, p) => showMyDeck(c, id(p, "deckId", "Deck"))),
      PUT: user((c, p) => updateMyDeck(c, id(p, "deckId", "Deck"))),
      DELETE: user((c, p) => deleteMyDeck(c, id(p, "deckId", "Deck"))),
    },
  ],
  ["me/stats", { GET: user(getMyStats) }],
  ["commanders", { GET: user(listCommanders) }],
  ["pods", { POST: user(createPod) }],
  ["claim", { POST: user(claimPod) }],
  ["invites/:token", { GET: user((c, p) => previewInvite(c, p.token!)) }],
  ["invites/:token/accept", { POST: user((c, p) => acceptInvite(c, p.token!)) }],
  ["pods/:podId", { GET: pod(showPod), PUT: pod(renamePod), DELETE: pod(deletePod) }],
  ["pods/:podId/members", { GET: pod(getMembers) }],
  ["pods/:podId/stats", { GET: pod(getPodStats) }],
  ["pods/:podId/export/games.csv", { GET: pod(exportGames) }],
  ["pods/:podId/export/decks.csv", { GET: pod(exportDecks) }],
  [
    "pods/:podId/members/:userId",
    {
      PUT: pod((c, p) => setMemberRole(c, id(p, "userId", "Member"))),
      DELETE: pod((c, p) => removeMember(c, id(p, "userId", "Member"))),
    },
  ],
  ["pods/:podId/invites", { GET: pod(listInvites), POST: pod(createInvite) }],
  ["pods/:podId/invites/:inviteId", { DELETE: pod((c, p) => revokeInvite(c, id(p, "inviteId", "Invite"))) }],
  ["pods/:podId/players", { GET: pod(listPlayers), POST: pod(createPlayer) }],
  [
    "pods/:podId/players/:playerId",
    {
      GET: pod((c, p) => showPlayer(c, id(p, "playerId", "Player"))),
      PUT: pod((c, p) => updatePlayer(c, id(p, "playerId", "Player"))),
      DELETE: pod((c, p) => deletePlayer(c, id(p, "playerId", "Player"))),
    },
  ],
  [
    "pods/:podId/players/:playerId/link",
    {
      POST: pod((c, p) => linkMe(c, id(p, "playerId", "Player"))),
      DELETE: pod((c, p) => unlink(c, id(p, "playerId", "Player"))),
    },
  ],
  ["pods/:podId/decks", { GET: pod(listDecks), POST: pod(createDeck) }],
  [
    "pods/:podId/decks/:deckId",
    {
      GET: pod((c, p) => showDeck(c, id(p, "deckId", "Deck"))),
      PUT: pod((c, p) => updateDeck(c, id(p, "deckId", "Deck"))),
      DELETE: pod((c, p) => deleteDeck(c, id(p, "deckId", "Deck"))),
    },
  ],
  ["pods/:podId/games", { GET: pod(listGames), POST: pod(createGame) }],
  [
    "pods/:podId/games/:gameId",
    {
      GET: pod((c, p) => showGame(c, id(p, "gameId", "Game"))),
      PUT: pod((c, p) => updateGame(c, id(p, "gameId", "Game"))),
      DELETE: pod((c, p) => deleteGame(c, id(p, "gameId", "Game"))),
    },
  ],
];

function match(pattern: string, path: string[]): Params | null {
  const parts = pattern.split("/");
  if (parts.length !== path.length) return null;
  const params: Params = {};
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    const seg = path[i]!;
    if (part.startsWith(":")) {
      if (!seg) return null;
      try {
        params[part.slice(1)] = decodeURIComponent(seg);
      } catch {
        return null; // malformed %-escape
      }
    } else if (part !== seg) {
      return null;
    }
  }
  return params;
}

function allowHeader(handlers: Record<string, Handler>): string {
  const methods = Object.keys(handlers);
  if (methods.includes("GET")) methods.splice(methods.indexOf("GET") + 1, 0, "HEAD");
  return methods.join(", ");
}

async function route(request: Request, env: Env, execution?: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  configureScryfall(env as Env & { SCRYFALL_API_URL?: string });
  // "/api/pods/3/players" -> ["pods", "3", "players"]
  const path = url.pathname.replace(/^\/api\/?/, "").replace(/\/$/, "").split("/");
  const method = request.method;

  try {
    for (const [pattern, handlers] of ROUTES) {
      const params = match(pattern, path);
      if (!params) continue;
      const handler = handlers[method] ?? (method === "HEAD" ? handlers.GET : undefined);
      if (!handler) {
        const res = new HttpError(405, "method not allowed").toResponse();
        res.headers.set("allow", allowHeader(handlers));
        return res;
      }
      if (handler.auth === "none") return await handler.run(env);
      const defer = (work: Promise<unknown>) => {
        const logged = work.catch((err) => console.error("background work failed", url.pathname, err));
        if (execution) execution.waitUntil(logged);
      };
      const ctx: Ctx = { env, db: env.DB, request, url, user: await signedInUser(request, env), defer };
      if (handler.auth === "user") return await handler.run(ctx, params);
      return await handler.run(await podAccess(ctx, parseId(params.podId, "Pod")), params);
    }
    // Only /api/* reaches the Worker (see run_worker_first in wrangler.jsonc);
    // everything else is the React app, served straight from static assets.
    throw new HttpError(404, "not found");
  } catch (err) {
    if (err instanceof HttpError) return err.toResponse();
    console.error("unhandled API error", method, url.pathname, err);
    return json({ error: "Something went wrong. Try again." }, { status: 500 });
  }
}

export default {
  fetch: route,
} satisfies ExportedHandler<Env>;
