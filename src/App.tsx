import { useEffect, useState, type ReactNode } from "react";
import type { Environment } from "../shared/status";
import { BottomNav, Loading, Notice, Page } from "./components/ui";
import { AccountPage } from "./pages/AccountPage";
import { ClaimPage } from "./pages/ClaimPage";
import { DeckFormPage } from "./pages/DeckFormPage";
import { DecksPage } from "./pages/DecksPage";
import { FinishGamePage } from "./pages/FinishGamePage";
import { GamePage } from "./pages/GamePage";
import { GameSetupPage } from "./pages/GameSetupPage";
import { GamesPage } from "./pages/GamesPage";
import { InvitePage } from "./pages/InvitePage";
import { MemberPage } from "./pages/MemberPage";
import { NewInvitePage } from "./pages/NewInvitePage";
import { NewPodPage } from "./pages/NewPodPage";
import { PlayerFormPage } from "./pages/PlayerFormPage";
import { PlayerPage } from "./pages/PlayerPage";
import { PlayersPage } from "./pages/PlayersPage";
import { PodMePage } from "./pages/PodMePage";
import { PodPage } from "./pages/PodPage";
import { RenamePodPage } from "./pages/RenamePodPage";
import { ENVIRONMENT_LABELS, StatusPage, fetchStatus } from "./pages/StatusPage";
import { WelcomePage } from "./pages/WelcomePage";
import { Link, match, navigate, useLocation } from "./router";
import { SessionProvider, useSessionLoader, type SessionState } from "./session";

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

function Redirect({ to }: { to: string }) {
  useEffect(() => navigate(to, { replace: true }), [to]);
  return null;
}

function NotFound() {
  return (
    <Page title="Not found">
      <Notice kind="info">
        There's nothing here. <Link to="/">Go home</Link>
      </Notice>
    </Page>
  );
}

/** Screens that work whether or not you're in a pod. */
function accountScreen(path: string, environment: Environment | null): ReactNode | undefined {
  let m: Record<string, string> | null;
  if ((m = match("/invite/:token", path))) return <InvitePage key={m.token} token={m.token!} />;
  if (path === "/account") return <AccountPage environment={environment} />;
  if (path === "/pods/new") return <NewPodPage />;
  if (path === "/claim") return <ClaimPage />;
  if (path === "/status") return <StatusPage />;
  return undefined;
}

/** Screens inside the current pod. */
function podScreen(path: string, query: URLSearchParams): ReactNode {
  let m: Record<string, string> | null;
  if (path === "/") return <Redirect to="/games" />;
  if (path === "/games") return <GamesPage />;
  if (path === "/games/new") return <GameSetupPage key="new" />;
  if ((m = match("/games/:id", path))) return <GamePage key={m.id} id={Number(m.id)} />;
  if ((m = match("/games/:id/players", path))) return <GameSetupPage key={m.id} id={Number(m.id)} />;
  if ((m = match("/games/:id/finish", path))) return <FinishGamePage key={m.id} id={Number(m.id)} />;
  if (path === "/players") return <PlayersPage />;
  if (path === "/players/new") return <PlayerFormPage />;
  if ((m = match("/players/:id", path))) return <PlayerPage key={m.id} id={Number(m.id)} />;
  if ((m = match("/players/:id/edit", path))) return <PlayerFormPage key={m.id} id={Number(m.id)} />;
  if (path === "/decks") return <DecksPage />;
  if (path === "/decks/new") return <DeckFormPage key={`new-${query.get("owner") ?? ""}`} query={query} />;
  if ((m = match("/decks/:id", path))) return <DeckFormPage key={m.id} id={Number(m.id)} query={query} />;
  if (path === "/pod") return <PodPage />;
  if (path === "/pod/me") return <PodMePage />;
  if (path === "/pod/invite") return <NewInvitePage />;
  if (path === "/pod/rename") return <RenamePodPage />;
  if ((m = match("/pod/members/:userId", path))) return <MemberPage key={m.userId} userId={Number(m.userId)} />;
  return <NotFound />;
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
  let inPod = false;
  if (path === "/status" && !session) {
    // Status works without signing in, to diagnose sign-in itself.
    body = <StatusPage />;
  } else if (state.kind !== "ready" || !session) {
    body = <Gate state={state.kind === "ready" ? { kind: "loading" } : state} />;
  } else {
    const account = accountScreen(path, environment);
    inPod = session.pod !== null;
    body = (
      <SessionProvider session={session}>
        {account ?? (session.pod ? podScreen(path, query) : path === "/" ? <WelcomePage /> : <Redirect to="/" />)}
        <BottomNav path={path} inPod={inPod} />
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
