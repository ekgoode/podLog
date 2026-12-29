import { api } from "../api";
import { Empty, Loading, Notice, Page, RowLink } from "../components/ui";
import { navigate } from "../router";
import { useLoad } from "../useLoad";

export function PlayersPage() {
  const [players, reload] = useLoad(api.players, []);

  return (
    <Page
      title="Players"
      action={
        <button type="button" className="primary" onClick={() => navigate("/players/new")}>
          Add player
        </button>
      }
    >
      {players.state === "loading" && <Loading />}
      {players.state === "error" && <Notice onRetry={reload}>{players.message}</Notice>}
      {players.state === "ready" &&
        (players.data.length === 0 ? (
          <Empty>No players yet. Add everyone in your pod to get started.</Empty>
        ) : (
          <ul className="list">
            {players.data.map((p) => (
              <RowLink
                key={p.id}
                to={`/players/${p.id}`}
                title={p.name}
                aside={`${p.deckCount} deck${p.deckCount === 1 ? "" : "s"}`}
              />
            ))}
          </ul>
        ))}
    </Page>
  );
}
