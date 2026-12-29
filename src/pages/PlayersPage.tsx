import { api } from "../api";
import { Empty, Loading, Notice, Page, RowLink } from "../components/ui";
import { navigate } from "../router";
import { usePod } from "../session";
import { useLoad } from "../useLoad";

export function PlayersPage() {
  const pod = usePod();
  const [players, reload] = useLoad(() => api.players(pod.id), [pod.id]);

  // Editors add anyone. Members who aren't on the roster yet can add or find themselves.
  const action = pod.permissions.editRoster ? (
    <button type="button" className="primary" onClick={() => navigate(pod.path("/players/new"))}>
      Add player
    </button>
  ) : pod.playerId === null ? (
    <button type="button" className="primary" onClick={() => navigate(pod.path("/me"))}>
      Add yourself
    </button>
  ) : null;

  return (
    <Page title="Players" eyebrow={pod.name} back={{ to: pod.path(""), label: "Pod" }} action={action}>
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
                to={pod.path(`/players/${p.id}`)}
                title={
                  <>
                    {p.name}
                    {p.id === pod.playerId && <span className="badge">You</span>}
                  </>
                }
                detail={p.linkedName && p.id !== pod.playerId && p.linkedName !== p.name ? p.linkedName : undefined}
                aside={`${p.deckCount} deck${p.deckCount === 1 ? "" : "s"}`}
              />
            ))}
          </ul>
        ))}
    </Page>
  );
}
