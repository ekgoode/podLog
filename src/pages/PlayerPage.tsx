import { useConfirm } from "../components/confirm";
import { useState } from "react";
import { api, errorMessage } from "../api";
import { Empty, Loading, Notice, Page, RowLink } from "../components/ui";
import { Link, navigate } from "../router";
import { usePod, useSession } from "../session";
import { useLoad } from "../useLoad";
import { DeckTitle, commanderLine } from "./deckText";

export function PlayerPage({ id }: { id: number }) {
  const ask = useConfirm();
  const pod = usePod();
  const { refresh } = useSession();
  const [data, reload] = useLoad(() => Promise.all([api.player(pod.id, id), api.decks(pod.id, id)]), [pod.id, id]);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const player = data.state === "ready" ? data.data[0] : null;
  const decks = data.state === "ready" ? data.data[1] : [];
  const isMe = player !== null && player.id === pod.playerId;
  // Your own decks are added from Me; editors add decks for players without an account.
  const addDeckPath = isMe ? "/me/decks/new" : player?.userId === null && pod.permissions.editPodDecks ? pod.path(`/decks/new?owner=${id}`) : null;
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

  async function remove() {
    if (!player) return;
    // Only decks the pod keeps for this player go with them; an account's own decks stay.
    const podDecks = decks.filter((d) => d.ownerUserId === null);
    const ok = await ask({
      title: `Delete ${player.name}?`,
      body:
        podDecks.length > 0 ? (
          <>
            <p>
              {podDecks.length === 1 ? "Their deck is deleted too:" : `Their ${podDecks.length} decks are deleted too:`}
            </p>
            <ul className="confirm-list">
              {podDecks.map((d) => (
                <li key={d.id}>{d.name}</li>
              ))}
            </ul>
            <p>This can't be undone.</p>
          </>
        ) : (
          <p>This can't be undone.</p>
        ),
      action:
        podDecks.length === 0
          ? `Delete ${player.name}`
          : `Delete ${player.name} and ${podDecks.length === 1 ? "1 deck" : `${podDecks.length} decks`}`,
    });
    if (!ok) return;
    void run(() => api.deletePlayer(pod.id, id, podDecks.length > 0), () => navigate(pod.path("/players"), { replace: true }));
  }

  async function unlink() {
    if (!player) return;
    const ok = await ask(
      isMe
        ? { title: `Unlink yourself from ${player.name}?`, body: <p>Their games stay with {player.name}; your decks stay with you.</p>, action: "Unlink me" }
        : {
            title: `Unlink ${player.linkedName ?? "this account"}?`,
            body: <p>{player.name} stays on the roster, without an account. Their own decks stay with them.</p>,
            action: "Unlink account",
          },
    );
    if (ok) void run(() => api.unlink(pod.id, id));
  }

  return (
    <Page
      title={player?.name ?? "Player"}
      eyebrow={pod.name}
      back={{ to: pod.path("/players"), label: "Players" }}
      action={
        player &&
        addDeckPath && (
          <button type="button" className="primary" onClick={() => navigate(addDeckPath)}>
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
            {player.userId !== null && !isMe && (
              <p className="hint">{player.name} has an account and adds their own decks.</p>
            )}
            {decks.length === 0 ? (
              <Empty>{isMe ? "You have no decks yet." : `${player.name} has no decks yet.`}</Empty>
            ) : (
              <ul className="list">
                {decks.map((d) => (
                  <RowLink
                    key={d.id}
                    to={d.ownerUserId !== null && isMe ? `/me/decks/${d.id}` : pod.path(`/decks/${d.id}`)}
                    title={<DeckTitle deck={d} />}
                    detail={commanderLine(d)}
                  />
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
              <button type="button" className="secondary" disabled={busy} onClick={() => void unlink()}>
                {isMe ? "This isn't me" : "Unlink account"}
              </button>
            )}
            {pod.permissions.editRoster && !player.deletable && (
              <p className="hint">{player.name} has played in games, so they can't be deleted.</p>
            )}
            {pod.permissions.editRoster && player.deletable && (
              <button type="button" className="danger" onClick={() => void remove()} disabled={busy}>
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
