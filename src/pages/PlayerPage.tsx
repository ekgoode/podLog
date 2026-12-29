import { useState } from "react";
import { api, errorMessage } from "../api";
import { Empty, Loading, Notice, Page, RowLink } from "../components/ui";
import { Link, navigate } from "../router";
import { useLoad } from "../useLoad";
import { commanderLine } from "./deckText";

export function PlayerPage({ id }: { id: number }) {
  const [data, reload] = useLoad(() => Promise.all([api.player(id), api.decks(id)]), [id]);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const player = data.state === "ready" ? data.data[0] : null;
  const decks = data.state === "ready" ? data.data[1] : [];

  async function remove() {
    if (!player || !confirm(`Delete ${player.name}? This can't be undone.`)) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await api.deletePlayer(id);
      navigate("/players", { replace: true });
    } catch (err) {
      setDeleteError(errorMessage(err));
      setDeleting(false);
    }
  }

  return (
    <Page
      title={player?.name ?? "Player"}
      back={{ to: "/players", label: "Players" }}
      action={
        player && (
          <button type="button" className="primary" onClick={() => navigate(`/decks/new?owner=${id}&from=player`)}>
            Add deck
          </button>
        )
      }
    >
      {data.state === "loading" && <Loading />}
      {data.state === "error" && (
        <Notice onRetry={data.status === 404 ? undefined : reload}>
          {data.status === 404 ? "This player doesn't exist any more." : data.message}
        </Notice>
      )}
      {player && (
        <>
          <section aria-labelledby="decks-heading">
            <h2 id="decks-heading">Decks</h2>
            {decks.length === 0 ? (
              <Empty>{player.name} has no decks yet.</Empty>
            ) : (
              <ul className="list">
                {decks.map((d) => (
                  <RowLink key={d.id} to={`/decks/${d.id}?from=player`} title={d.name} detail={commanderLine(d)} />
                ))}
              </ul>
            )}
          </section>

          <section className="secondary-actions" aria-label="Manage player">
            <Link to={`/players/${id}/edit`} className="button secondary">
              Rename {player.name}
            </Link>
            <button type="button" className="danger" onClick={() => void remove()} disabled={deleting}>
              {deleting ? "Deleting…" : `Delete ${player.name}`}
            </button>
            {deleteError && <Notice>{deleteError}</Notice>}
          </section>
        </>
      )}
    </Page>
  );
}
