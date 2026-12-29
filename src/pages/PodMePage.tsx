import { useConfirm } from "../components/confirm";
import { useState } from "react";
import { api, errorMessage } from "../api";
import { Loading, Notice, Page } from "../components/ui";
import { navigate } from "../router";
import { usePod, useSession } from "../session";
import { useLoad } from "../useLoad";

/** "Which player are you?": link yourself to a roster entry, or add yourself. */
export function PodMePage() {
  const ask = useConfirm();
  const pod = usePod();
  const { user, refresh } = useSession();
  const [players] = useLoad(() => api.players(pod.id), [pod.id]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const unlinked = players.state === "ready" ? players.data.filter((p) => p.userId === null) : [];
  const taken = players.state === "ready" && players.data.some((p) => p.name.toLowerCase() === user.displayName.toLowerCase());

  async function run(work: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await work();
      await refresh();
      navigate(pod.path("/players"), { replace: true });
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  if (pod.playerId !== null) {
    return (
      <Page title="You're on the roster" eyebrow={pod.name} back={{ to: pod.path(""), label: "Pod" }}>
        <p>You play as {pod.playerName} in this pod.</p>
      </Page>
    );
  }

  return (
    <Page
      title="Which player are you?"
      eyebrow={pod.name}
      back={{ to: pod.path(""), label: "Pod" }}
      action={
        players.state === "ready" &&
        !taken && (
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={() => void run(() => api.createPlayer(pod.id, { name: user.displayName, me: true }))}
          >
            I'm new: add me as {user.displayName}
          </button>
        )
      }
    >
      {players.state === "loading" && <Loading />}
      {players.state === "error" && <Notice>{players.message}</Notice>}
      {players.state === "ready" && (
        <div className="stack">
          <p>
            Link your account to your player, so your games and decks are yours. Already on the list? Tap your name.
          </p>
          {unlinked.length > 0 ? (
            <ul className="list">
              {unlinked.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    className="row-link row-button"
                    disabled={busy}
                    onClick={() =>
                      void ask({ title: `Are you ${p.name}?`, body: <p>Your account is linked to {p.name} in {pod.name}, and their decks become yours.</p>, action: `Yes, I'm ${p.name}`, danger: false }).then(
                        (ok) => ok && void run(() => api.linkMe(pod.id, p.id)),
                      )
                    }
                  >
                    <span className="row-text">
                      <span className="row-title">{p.name}</span>
                      <span className="row-detail">
                        {p.deckCount} deck{p.deckCount === 1 ? "" : "s"}
                      </span>
                    </span>
                    <span className="row-aside">This is me</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="empty">Everyone on the roster is already linked.</p>
          )}
          {taken && (
            <Notice kind="info">
              There's already a player called {user.displayName}. If that's you, tap it above. If not, change your name
              in Account first.
            </Notice>
          )}
          {error && <Notice>{error}</Notice>}
        </div>
      )}
    </Page>
  );
}
