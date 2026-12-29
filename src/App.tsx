import { useEffect, useState, type ReactNode } from "react";
import type { Environment } from "../shared/status";
import { BottomNav, Notice, Page } from "./components/ui";
import { DeckFormPage } from "./pages/DeckFormPage";
import { DecksPage } from "./pages/DecksPage";
import { PlayerFormPage } from "./pages/PlayerFormPage";
import { PlayerPage } from "./pages/PlayerPage";
import { PlayersPage } from "./pages/PlayersPage";
import { ENVIRONMENT_LABELS, StatusPage, fetchStatus } from "./pages/StatusPage";
import { Link, match, navigate, useLocation } from "./router";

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

function screen(path: string, query: URLSearchParams): ReactNode {
  let m: Record<string, string> | null;
  if (path === "/") return <Redirect to="/players" />;
  if (path === "/players") return <PlayersPage />;
  if (path === "/players/new") return <PlayerFormPage />;
  if ((m = match("/players/:id", path))) return <PlayerPage key={m.id} id={Number(m.id)} />;
  if ((m = match("/players/:id/edit", path))) return <PlayerFormPage key={m.id} id={Number(m.id)} />;
  if (path === "/decks") return <DecksPage />;
  if (path === "/decks/new") return <DeckFormPage key={`new-${query.get("owner") ?? ""}`} query={query} />;
  if ((m = match("/decks/:id", path))) return <DeckFormPage key={m.id} id={Number(m.id)} query={query} />;
  if (path === "/status") return <StatusPage />;
  return (
    <Page title="Not found">
      <Notice kind="info">
        There's nothing here. <Link to="/players">Go to players</Link>
      </Notice>
    </Page>
  );
}

export function App() {
  const { path, query } = useLocation();
  const environment = useEnvironment();

  return (
    <div className="app">
      {environment && environment !== "production" && (
        <div className={`env-banner env-banner-${environment}`}>
          {ENVIRONMENT_LABELS[environment]}: test data, not your real games
        </div>
      )}
      {screen(path, query)}
      <BottomNav path={path} />
    </div>
  );
}
