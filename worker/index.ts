import { HttpError, json, parseId } from "./http";
import { createDeck, deleteDeck, listDecks, showDeck, updateDeck } from "./routes/decks";
import { createPlayer, deletePlayer, listPlayers, showPlayer, updatePlayer } from "./routes/players";
import { getStatus } from "./routes/status";

type Handler = () => Promise<Response>;

/** Picks the handler for a method, or answers 405 listing the allowed ones. */
function byMethod(method: string, handlers: Record<string, Handler>): Promise<Response> {
  const handler = handlers[method] ?? (method === "HEAD" ? handlers.GET : undefined);
  if (handler) return handler();
  throw new HttpError(405, "method not allowed");
}

function allowHeader(path: string[]): string | null {
  if (path.length === 1 && path[0] === "status") return "GET, HEAD";
  if (path.length === 1) return "GET, HEAD, POST";
  if (path.length === 2) return "GET, HEAD, PUT, DELETE";
  return null;
}

async function route(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  // "/api/players/3" -> ["players", "3"]
  const path = url.pathname.replace(/^\/api\/?/, "").replace(/\/$/, "").split("/");
  const [resource, id] = path;
  const method = request.method;

  try {
    if (path.length === 1 && resource === "status") {
      return await byMethod(method, { GET: () => getStatus(env) });
    }
    if (resource === "players" && path.length <= 2) {
      if (id === undefined) {
        return await byMethod(method, {
          GET: () => listPlayers(env),
          POST: () => createPlayer(env, request),
        });
      }
      const playerId = parseId(id, "Player");
      return await byMethod(method, {
        GET: () => showPlayer(env, playerId),
        PUT: () => updatePlayer(env, playerId, request),
        DELETE: () => deletePlayer(env, playerId),
      });
    }
    if (resource === "decks" && path.length <= 2) {
      if (id === undefined) {
        return await byMethod(method, {
          GET: () => listDecks(env, url),
          POST: () => createDeck(env, request),
        });
      }
      const deckId = parseId(id, "Deck");
      return await byMethod(method, {
        GET: () => showDeck(env, deckId),
        PUT: () => updateDeck(env, deckId, request),
        DELETE: () => deleteDeck(env, deckId),
      });
    }
    // Only /api/* reaches the Worker (see run_worker_first in wrangler.jsonc);
    // everything else is the React app, served straight from static assets.
    throw new HttpError(404, "not found");
  } catch (err) {
    if (err instanceof HttpError) {
      const res = err.toResponse();
      const allow = err.status === 405 ? allowHeader(path) : null;
      if (allow) res.headers.set("allow", allow);
      return res;
    }
    console.error("unhandled API error", method, url.pathname, err);
    return json({ error: "Something went wrong. Try again." }, { status: 500 });
  }
}

export default {
  fetch: route,
} satisfies ExportedHandler<Env>;
