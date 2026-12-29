import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { can, type MeResponse, type PodSummary, type Role, type User } from "../shared/types";
import { ApiRequestError, api, errorMessage, onSignedOut } from "./api";

const POD_KEY = "podlog.pod";

export type SessionState =
  | { kind: "loading" }
  | { kind: "signed-out" }
  | { kind: "not-set-up" }
  | { kind: "error"; message: string }
  | { kind: "ready"; me: MeResponse };

interface Session {
  user: User;
  pods: PodSummary[];
  /** The pod you're looking at, or null if you're not in any. */
  pod: PodSummary | null;
  choosePod: (podId: number) => void;
  /** Reloads your account and pods (after joining, renaming, linking...). */
  refresh: () => Promise<MeResponse>;
  setMe: (me: MeResponse) => void;
}

const SessionContext = createContext<Session | null>(null);

function pickPod(pods: PodSummary[], wanted: number | null): PodSummary | null {
  return pods.find((p) => p.id === wanted) ?? pods[0] ?? null;
}

export function useSessionLoader(): [SessionState, Session | null] {
  const [state, setState] = useState<SessionState>({ kind: "loading" });
  const [podId, setPodId] = useState<number | null>(() => Number(localStorage.getItem(POD_KEY)) || null);

  const load = useCallback(async () => {
    try {
      const me = await api.me();
      setState({ kind: "ready", me });
      return me;
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 401) setState({ kind: "signed-out" });
      else if (err instanceof ApiRequestError && err.status === 503) setState({ kind: "not-set-up" });
      else setState({ kind: "error", message: errorMessage(err) });
      throw err;
    }
  }, []);

  useEffect(() => {
    load().catch(() => undefined);
    return onSignedOut(() => setState({ kind: "signed-out" }));
  }, [load]);

  const choosePod = useCallback((id: number) => {
    localStorage.setItem(POD_KEY, String(id));
    setPodId(id);
  }, []);

  const session = useMemo<Session | null>(() => {
    if (state.kind !== "ready") return null;
    return {
      user: state.me.user,
      pods: state.me.pods,
      pod: pickPod(state.me.pods, podId),
      choosePod,
      refresh: load,
      setMe: (me) => setState({ kind: "ready", me }),
    };
  }, [state, podId, choosePod, load]);

  return [state, session];
}

export function SessionProvider({ session, children }: { session: Session; children: ReactNode }) {
  return <SessionContext.Provider value={session}>{children}</SessionContext.Provider>;
}

export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error("useSession outside SessionProvider");
  return session;
}

/** For screens inside a pod. The app only shows them when you have one. */
export function usePod(): PodSummary & { permissions: Permissions } {
  const { pod } = useSession();
  if (!pod) throw new Error("usePod without a pod");
  return { ...pod, permissions: permissionsFor(pod.role, pod.playerId) };
}

export interface Permissions {
  managePod: boolean;
  editRoster: boolean;
  /** Can add, edit or delete decks owned by this player. */
  editDecksOf: (ownerId: number) => boolean;
  /** Can add decks at all (editors, or members linked to a player). */
  addDecks: boolean;
  editGames: boolean;
}

export function permissionsFor(role: Role, playerId: number | null): Permissions {
  return {
    managePod: can.managePod(role),
    editRoster: can.editRoster(role),
    editDecksOf: (ownerId) => can.editAllDecks(role) || ownerId === playerId,
    addDecks: can.editAllDecks(role) || playerId !== null,
    editGames: can.editGames(role),
  };
}
