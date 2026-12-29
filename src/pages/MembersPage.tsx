import { useConfirm } from "../components/confirm";
import { useState } from "react";
import { ROLE_LABELS, type Invite } from "../../shared/types";
import { api, errorMessage } from "../api";
import { Loading, Notice, Page, RowLink } from "../components/ui";
import { Link, navigate } from "../router";
import { usePod, useSession } from "../session";
import { useLoad } from "../useLoad";

function inviteSummary(i: Invite): string {
  const uses = i.maxUses === null ? `${i.uses} joined` : `${i.uses} of ${i.maxUses} used`;
  const expires = new Date(i.expiresAt).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return `${uses} · until ${expires}`;
}

/** Who's in the pod, their roles, and (for the owner) invite links. */
export function MembersPage() {
  const ask = useConfirm();
  const pod = usePod();
  const { user, refresh } = useSession();
  const [data, reload] = useLoad(
    () => Promise.all([api.members(pod.id), pod.permissions.managePod ? api.invites(pod.id) : Promise.resolve([])]),
    [pod.id, pod.role],
  );
  const [error, setError] = useState<string | null>(null);

  const members = data.state === "ready" ? data.data[0] : [];
  const invites = (data.state === "ready" ? data.data[1] : []).filter((i) => i.state === "active");

  async function cancel(invite: Invite) {
    const ok = await ask({
      title: "Cancel this invite link?",
      body: <p>Anyone who hasn't used it yet won't be able to join with it.</p>,
      action: "Cancel invite link",
    });
    if (!ok) return;
    setError(null);
    try {
      await api.revokeInvite(pod.id, invite.id);
      reload();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function deletePod() {
    setError(null);
    let counts: { games: number; players: number; decks: number };
    try {
      const [games, players, decks] = await Promise.all([api.games(pod.id), api.players(pod.id), api.decks(pod.id)]);
      counts = { games: games.length, players: players.length, decks: decks.filter((d) => d.ownerUserId === null).length };
    } catch (err) {
      setError(errorMessage(err));
      return;
    }
    const n = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;
    const ok = await ask({
      title: `Delete ${pod.name}?`,
      body: (
        <>
          <p>
            This deletes the pod and everything in it: {n(counts.games, "game")}, {n(counts.players, "player")}
            {counts.decks > 0 && <>, and {n(counts.decks, "deck")} of players without an account</>}. Everyone loses access to it.
          </p>
          <p>Members keep their own decks. This can't be undone.</p>
        </>
      ),
      action: `Delete ${pod.name}`,
    });
    if (!ok) return;
    try {
      await api.deletePod(pod.id);
      await refresh();
      navigate("/pods", { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <Page
      title="Members"
      eyebrow={pod.name}
      back={{ to: pod.path(""), label: "Pod" }}
      action={
        pod.permissions.managePod && (
          <button type="button" className="primary" onClick={() => navigate(pod.path("/invite"))}>
            Invite people
          </button>
        )
      }
    >
      {data.state === "loading" && <Loading />}
      {data.state === "error" && <Notice onRetry={reload}>{data.message}</Notice>}

      {data.state === "ready" && (
        <section aria-labelledby="members-heading">
          <h2 id="members-heading">{members.length} member{members.length === 1 ? "" : "s"}</h2>
          <ul className="list">
            {members.map((m) => (
              <RowLink
                key={m.userId}
                to={pod.path(`/members/${m.userId}`)}
                title={
                  <>
                    {m.displayName}
                    {m.userId === user.id && <span className="badge">You</span>}
                  </>
                }
                detail={m.playerName ? `Plays as ${m.playerName}` : "Not on the roster yet"}
                aside={ROLE_LABELS[m.role]}
              />
            ))}
          </ul>
        </section>
      )}

      {pod.permissions.managePod && data.state === "ready" && (
        <section aria-labelledby="invites-heading">
          <h2 id="invites-heading">Open invite links</h2>
          {invites.length === 0 ? (
            <p className="empty">No open links. Invite people to make one.</p>
          ) : (
            <ul className="list">
              {invites.map((i) => (
                <li key={i.id} className="row-static">
                  <span className="row-text">
                    <span className="row-title">{ROLE_LABELS[i.role]} link</span>
                    <span className="row-detail">{inviteSummary(i)}</span>
                  </span>
                  <button type="button" className="text-button" onClick={() => void cancel(i)}>
                    Cancel
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p className="muted">For safety, a link is only shown once, when you make it. Lost one? Cancel it and make another.</p>
        </section>
      )}

      {error && <Notice>{error}</Notice>}

      {pod.permissions.managePod && (
        <section className="secondary-actions" aria-label="Manage pod">
          <Link to={pod.path("/rename")} className="button secondary">
            Rename pod
          </Link>
          <button type="button" className="danger" onClick={() => void deletePod()}>
            Delete pod
          </button>
        </section>
      )}
    </Page>
  );
}
