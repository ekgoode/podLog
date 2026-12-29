import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { can, type MeResponse, type PodSummary, type Role, type User } from "../shared/types";
import { ApiRequestError, api, errorMessage, onSignedOut } from "./api";

/** The last pod you opened, so the app can reopen it. */
const LAST_POD_KEY = "podlog.pod";

export type SessionState =
  | { kind: "loading" }
  | { kind: "signed-out" }
  | { kind: "not-set-up" }
  | { kind: "error"; message: string }
  | { kind: "ready"; me: MeResponse };

interface Session {
  user: User;
  pods: PodSummary[];
  /** The last pod you opened, if you're still in it. */
  lastPod: PodSummary | null;
  /** Reloads your account and pods (after joining, renaming, linking...). */
  refresh: () => Promise<MeResponse>;
  setMe: (me: MeResponse) => void;
}

const SessionContext = createContext<Session | null>(null);


export function useSessionLoader(): [SessionState, Session | null] {
  const [state, setState] = useState<SessionState>({ kind: "loading" });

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

  const session = useMemo<Session | null>(() => {
    if (state.kind !== "ready") return null;
    return {
      user: state.me.user,
      pods: state.me.pods,
      lastPod: state.me.pods.find((p) => p.id === Number(localStorage.getItem(LAST_POD_KEY))) ?? null,
      refresh: load,
      setMe: (me) => setState({ kind: "ready", me }),
    };
  }, [state, load]);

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

export type PodView = PodSummary & {
  permissions: Permissions;
  /** A link inside this pod: path("/games") is "/pods/3/games". */
  path: (sub: string) => string;
};

const PodContext = createContext<PodView | null>(null);

/** Wraps the screens under /pods/:podId. */
export function PodProvider({ pod, children }: { pod: PodSummary; children: ReactNode }) {
  useEffect(() => localStorage.setItem(LAST_POD_KEY, String(pod.id)), [pod.id]);
  const view = useMemo<PodView>(
    () => ({ ...pod, permissions: permissionsFor(pod.role, pod.playerId), path: (sub) => `/pods/${pod.id}${sub}` }),
    [pod],
  );
  return <PodContext.Provider value={view}>{children}</PodContext.Provider>;
}

/** For screens inside a pod (under /pods/:podId). */
export function usePod(): PodView {
  const pod = useContext(PodContext);
  if (!pod) throw new Error("usePod outside PodProvider");
  return pod;
}

/** A link to somewhere inside a pod, from outside one. */
export const podPath = (podId: number, sub = "") => `/pods/${podId}${sub}`;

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
