import { useState } from "react";
import { api, errorMessage } from "../api";
import { Empty, Loading, Notice, Page, RowLink } from "../components/ui";
import { Link, navigate } from "../router";
import { usePod, useSession } from "../session";
import { useLoad } from "../useLoad";
import { DeckTitle, commanderLine } from "./deckText";

export function PlayerPage({ id }: { id: number }) {
  const pod = usePod();
  const { refresh } = useSession();
  const [data, reload] = useLoad(() => Promise.all([api.player(pod.id, id), api.decks(pod.id, id)]), [pod.id, id]);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const player = data.state === "ready" ? data.data[0] : null;
  const decks = data.state === "ready" ? data.data[1] : [];
  const isMe = player !== null && player.id === pod.playerId;
  const canEditDecks = pod.permissions.editDecksOf(id);
  const canRename = pod.permissions.editRoster || isMe;

  async function run(work: () => Promise<unknown>, after?: () => void) {
    setBusy(true);
    setActionError(null);
    try {
      await work();
      await refresh();
      if (after) after();
      else reload();
    } catch (err) {
      setActionError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  function remove() {
    if (!player || !confirm(`Delete ${player.name}? This can't be undone.`)) return;
    void run(() => api.deletePlayer(pod.id, id), () => navigate(pod.path("/players"), { replace: true }));
  }

  function unlink() {
    if (!player) return;
    const question = isMe
      ? `Unlink yourself from ${player.name}? Their games and decks stay.`
      : `Unlink ${player.linkedName ?? "this account"} from ${player.name}?`;
    if (confirm(question)) void run(() => api.unlink(pod.id, id));
  }

  return (
    <Page
      title={player?.name ?? "Player"}
      eyebrow={pod.name}
      back={{ to: pod.path("/players"), label: "Players" }}
      action={
        player &&
        canEditDecks && (
          <button type="button" className="primary" onClick={() => navigate(pod.path(`/decks/new?owner=${id}`))}>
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
          <p className="muted">
            {isMe
              ? "This is you."
              : player.linkedName
                ? `Linked to ${player.linkedName}'s account.`
                : "Not linked to an account yet."}
          </p>
          <section aria-labelledby="decks-heading">
            <h2 id="decks-heading">Decks</h2>
            {decks.length === 0 ? (
              <Empty>{player.name} has no decks yet.</Empty>
            ) : (
              <ul className="list">
                {decks.map((d) => (
                  <RowLink key={d.id} to={pod.path(`/decks/${d.id}`)} title={<DeckTitle deck={d} />} detail={commanderLine(d)} />
                ))}
              </ul>
            )}
          </section>

          <section className="secondary-actions" aria-label="Manage player">
            {player.userId === null && pod.playerId === null && (
              <button type="button" className="secondary" disabled={busy} onClick={() => void run(() => api.linkMe(pod.id, id))}>
                This is me
              </button>
            )}
            {canRename && (
              <Link to={pod.path(`/players/${id}/edit`)} className="button secondary">
                Rename {isMe ? "yourself" : player.name}
              </Link>
            )}
            {player.userId !== null && (isMe || pod.permissions.editRoster) && (
              <button type="button" className="secondary" disabled={busy} onClick={unlink}>
                {isMe ? "This isn't me" : "Unlink account"}
              </button>
            )}
            {pod.permissions.editRoster && (
              <button type="button" className="danger" onClick={remove} disabled={busy}>
                Delete {player.name}
              </button>
            )}
            {actionError && <Notice>{actionError}</Notice>}
          </section>
        </>
      )}
    </Page>
  );
}
