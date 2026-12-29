import { useEffect, useState, type ReactNode } from "react";
import type { Environment } from "../shared/status";
import { ConfirmProvider } from "./components/confirm";
import { UnsavedBar } from "./components/saveStatus";
import { useUnsavedGames } from "./gameSaves";
import { BottomNav, Loading, Notice, Page } from "./components/ui";
import { ClaimPage } from "./pages/ClaimPage";
import { DataPage } from "./pages/DataPage";
import { MyDeckFormPage, PodDeckPage } from "./pages/DeckFormPage";
import { FinishGamePage } from "./pages/FinishGamePage";
import { GamePage } from "./pages/GamePage";
import { GameSetupPage } from "./pages/GameSetupPage";
import { GamesPage } from "./pages/GamesPage";
import { InvitePage } from "./pages/InvitePage";
import { MePage } from "./pages/MePage";
import { MemberPage } from "./pages/MemberPage";
import { MembersPage } from "./pages/MembersPage";
import { NewInvitePage } from "./pages/NewInvitePage";
import { NewPodPage } from "./pages/NewPodPage";
import { PlayerFormPage } from "./pages/PlayerFormPage";
import { PlayerPage } from "./pages/PlayerPage";
import { PlayersPage } from "./pages/PlayersPage";
import { PodHomePage } from "./pages/PodHomePage";
import { PodMePage } from "./pages/PodMePage";
import { PodsPage } from "./pages/PodsPage";
import { RenamePodPage } from "./pages/RenamePodPage";
import { ENVIRONMENT_LABELS, StatusPage, fetchStatus } from "./pages/StatusPage";
import { Link, match, navigate, useLocation } from "./router";
import { PodProvider, SessionProvider, podPath, useSessionLoader, useSession, type SessionState } from "./session";

function useEnvironment(): Environment | null {
  const [env, setEnv] = useState<Environment | null>(null);
  useEffect(() => {
    fetchStatus().then(
      (s) => setEnv(s.environment),
      () => undefined,
    );
  }, []);
  return env;
}

function UnsavedGamesBar({ path }: { path: string }) {
  return <UnsavedBar path={path} unsaved={useUnsavedGames()} />;
}

function Redirect({ to }: { to: string }) {
  useEffect(() => navigate(to, { replace: true }), [to]);
  return null;
}

function NotFound() {
  return (
    <Page title="Not found">
      <Notice kind="info">
        There's nothing here. <Link to="/pods">Go to your pods</Link>
      </Notice>
    </Page>
  );
}

/** Screens outside any one pod. */
function topScreen(path: string, query: URLSearchParams, environment: Environment | null): ReactNode | undefined {
  let m: Record<string, string> | null;
  if (path === "/") return <Home />;
  if (path === "/pods") return <PodsPage />;
  if (path === "/pods/new") return <NewPodPage />;
  if (path === "/claim") return <ClaimPage />;
  if ((m = match("/invite/:token", path))) return <InvitePage key={m.token} token={m.token!} />;
  if (path === "/me") return <MePage environment={environment} />;
  if (path === "/me/decks/new") return <MyDeckFormPage key="new" />;
  if ((m = match("/me/decks/:id", path))) return <MyDeckFormPage key={m.id} id={Number(m.id)} />;
  if (path === "/data") return <DataPage query={query} />;
  if ((m = match("/data/pods/:podId", path))) return <DataPage key={m.podId} podId={Number(m.podId)} query={query} />;
  if (path === "/status") return <StatusPage />;
  // Addresses from before pods had their own section, e.g. saved bookmarks.
  if (path === "/account" || path === "/decks") return <Redirect to="/me" />;
  if (path === "/games" || path === "/players" || path === "/pod") return <Home sub={path === "/pod" ? "" : path} />;
  return undefined;
}

/** "/" reopens the last pod you used (at `sub` inside it), or lists your pods. */
function Home({ sub = "" }: { sub?: string }) {
  const { pods, lastPod } = useSession();
  const target = lastPod ?? (pods.length === 1 ? pods[0]! : null);
  return <Redirect to={target ? podPath(target.id, sub) : "/pods"} />;
}

/** Screens inside a pod: everything under /pods/:podId. */
function podScreen(sub: string, query: URLSearchParams): ReactNode {
  let m: Record<string, string> | null;
  if (sub === "") return <PodHomePage />;
  if (sub === "/games") return <GamesPage />;
  if (sub === "/games/new") return <GameSetupPage key="new" />;
  if ((m = match("/games/:id", sub))) return <GamePage key={m.id} id={Number(m.id)} />;
  if ((m = match("/games/:id/players", sub))) return <GameSetupPage key={m.id} id={Number(m.id)} />;
  if ((m = match("/games/:id/finish", sub))) return <FinishGamePage key={m.id} id={Number(m.id)} />;
  if (sub === "/players") return <PlayersPage />;
  if (sub === "/players/new") return <PlayerFormPage />;
  if ((m = match("/players/:id", sub))) return <PlayerPage key={m.id} id={Number(m.id)} />;
  if ((m = match("/players/:id/edit", sub))) return <PlayerFormPage key={m.id} id={Number(m.id)} />;
  if (sub === "/decks/new") return <PodDeckPage key={`new-${query.get("owner") ?? ""}`} query={query} />;
  if ((m = match("/decks/:id", sub))) return <PodDeckPage key={m.id} id={Number(m.id)} query={query} />;
  if (sub === "/members") return <MembersPage />;
  if ((m = match("/members/:userId", sub))) return <MemberPage key={m.userId} userId={Number(m.userId)} />;
  if (sub === "/invite") return <NewInvitePage />;
  if (sub === "/rename") return <RenamePodPage />;
  if (sub === "/me") return <PodMePage />;
  return <NotFound />;
}

function SignedInScreen({ path, query, environment }: { path: string; query: URLSearchParams; environment: Environment | null }) {
  const { pods } = useSession();
  const top = topScreen(path, query, environment);
  if (top !== undefined) return top;
  const m = /^\/pods\/(\d+)(\/.*)?$/.exec(path);
  if (!m) return <NotFound />;
  const pod = pods.find((p) => p.id === Number(m[1]));
  // Pods you've left (or were never in) look like they don't exist.
  if (!pod) return <NotFound />;
  return (
    <PodProvider key={pod.id} pod={pod}>
      {podScreen(m[2] ?? "", query)}
    </PodProvider>
  );
}

/** Full-screen messages for before you're signed in. */
function Gate({ state }: { state: Exclude<SessionState, { kind: "ready" }> }) {
  if (state.kind === "loading") {
    return (
      <div className="gate">
        <Loading />
      </div>
    );
  }
  return (
    <div className="gate">
      <img src="/favicon.svg" alt="" />
      <h1>podlog</h1>
      {state.kind === "signed-out" && (
        <>
          <p>You're signed out. Sign in with your email to see your pods.</p>
          {/* A full page load goes through Cloudflare Access, which shows the sign-in page. */}
          <button type="button" className="primary" onClick={() => location.assign(location.pathname + location.search)}>
            Sign in
          </button>
        </>
      )}
      {state.kind === "not-set-up" && (
        <>
          <p>Sign-in isn't set up for this copy of podlog yet, so nobody can get in.</p>
          <Link to="/status" className="button secondary">
            App status
          </Link>
        </>
      )}
      {state.kind === "error" && (
        <>
          <Notice>{state.message}</Notice>
          <button type="button" className="primary" onClick={() => location.reload()}>
            Try again
          </button>
        </>
      )}
    </div>
  );
}

export function App() {
  const { path, query } = useLocation();
  const environment = useEnvironment();
  const [state, session] = useSessionLoader();

  let body: ReactNode;
  if (path === "/status" && !session) {
    // Status works without signing in, to diagnose sign-in itself.
    body = <StatusPage />;
  } else if (state.kind !== "ready" || !session) {
    body = <Gate state={state.kind === "ready" ? { kind: "loading" } : state} />;
  } else {
    body = (
      <SessionProvider session={session}>
        <ConfirmProvider>
        <SignedInScreen path={path} query={query} environment={environment} />
        <UnsavedGamesBar path={path} />
        <BottomNav path={path} />
        </ConfirmProvider>
      </SessionProvider>
    );
  }

  return (
    <div className="app">
      {environment && environment !== "production" && (
        <div className={`env-banner env-banner-${environment}`}>
          {ENVIRONMENT_LABELS[environment]}: test data, not your real games
        </div>
      )}
      {body}
    </div>
  );
}
