import { useCallback, useEffect, useState } from "react";
import { TABLES, type StatusResponse, type TableName } from "../../shared/status";
import { Page } from "../components/ui";

type State =
  | { kind: "loading" }
  | { kind: "loaded"; status: StatusResponse }
  | { kind: "unreachable"; message: string };

const TABLE_LABELS: Record<TableName, string> = {
  users: "Accounts",
  pods: "Pods",
  players: "Players",
  decks: "Decks",
  games: "Games",
  game_players: "Game seats",
};

export const ENVIRONMENT_LABELS = {
  production: "Production",
  preview: "Preview",
  development: "Local",
} as const;

export async function fetchStatus(): Promise<StatusResponse> {
  const res = await fetch("/api/status", { cache: "no-store" });
  // A 503 still carries a StatusResponse describing the database error.
  if (!res.ok && res.status !== 503) throw new Error(`Server answered ${res.status}`);
  return (await res.json()) as StatusResponse;
}

export function StatusPage() {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      setState({ kind: "loaded", status: await fetchStatus() });
    } catch (err) {
      setState({
        kind: "unreachable",
        message: err instanceof Error ? err.message : "Could not reach the server",
      });
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const status = state.kind === "loaded" ? state.status : null;

  return (
    <Page
      title="Status"
      action={
        <button type="button" className="primary" onClick={() => void load()} disabled={refreshing}>
          {refreshing ? "Checking…" : "Refresh"}
        </button>
      }
    >
      <div aria-busy={state.kind === "loading"} className="stack">
        <section className="card" aria-labelledby="db-heading">
          <h2 id="db-heading">Database</h2>
          <DatabaseState state={state} />
        </section>

        {status && (
          <section className="card" aria-labelledby="env-heading">
            <h2 id="env-heading">Environment</h2>
            <p className="state">
              <span className={`env env-${status.environment}`}>{ENVIRONMENT_LABELS[status.environment]}</span>
            </p>
          </section>
        )}

        {status && (
          <section className="card" aria-labelledby="signin-heading">
            <h2 id="signin-heading">Sign-in</h2>
            {status.signIn === "access" && (
              <p className="state state-good">
                <span className="dot" aria-hidden="true" /> Cloudflare Access
              </p>
            )}
            {status.signIn === "not_configured" && (
              <>
                <p className="state state-bad">
                  <span className="dot" aria-hidden="true" /> Not set up
                </p>
                <p className="detail">The Access team domain or audience tag is missing, so nobody can sign in.</p>
              </>
            )}
            {status.signIn === "development" && <p className="state">Local test accounts</p>}
          </section>
        )}

        {status?.database === "connected" && (
          <>
            <section className="card" aria-labelledby="tables-heading">
              <h2 id="tables-heading">Rows</h2>
              <ul className="counts">
                {TABLES.map((table) => (
                  <li key={table}>
                    <span>{TABLE_LABELS[table]}</span>
                    <strong>{status.tables[table].toLocaleString()}</strong>
                  </li>
                ))}
              </ul>
            </section>
            <p className="meta">
              {status.migrations.applied} migration{status.migrations.applied === 1 ? "" : "s"} applied
              {status.migrations.latest ? ` · latest ${status.migrations.latest}` : ""}
            </p>
          </>
        )}

        {status && <p className="meta">Checked {new Date(status.checkedAt).toLocaleTimeString()}</p>}
      </div>
    </Page>
  );
}

function DatabaseState({ state }: { state: State }) {
  if (state.kind === "loading") {
    return <p className="state">Checking…</p>;
  }
  if (state.kind === "unreachable") {
    return (
      <>
        <p className="state state-bad">
          <span className="dot" aria-hidden="true" /> Server unreachable
        </p>
        <p className="detail">{state.message}</p>
      </>
    );
  }
  if (state.status.database === "connected") {
    return (
      <p className="state state-good">
        <span className="dot" aria-hidden="true" /> Connected
      </p>
    );
  }
  return (
    <>
      <p className="state state-bad">
        <span className="dot" aria-hidden="true" /> Not connected
      </p>
      <p className="detail">{state.status.error}</p>
    </>
  );
}
