import { useState } from "react";
import { ROLE_DESCRIPTIONS, ROLE_LABELS, type Invite } from "../../shared/types";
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

/** The pod: who's in it, their roles, and (for the owner) invite links. */
export function PodPage() {
  const pod = usePod();
  const { user } = useSession();
  const [data, reload] = useLoad(
    () => Promise.all([api.members(pod.id), pod.permissions.managePod ? api.invites(pod.id) : Promise.resolve([])]),
    [pod.id, pod.role],
  );
  const [error, setError] = useState<string | null>(null);

  const members = data.state === "ready" ? data.data[0] : [];
  const invites = (data.state === "ready" ? data.data[1] : []).filter((i) => i.state === "active");

  async function cancel(invite: Invite) {
    if (!confirm("Cancel this invite link? Anyone who hasn't used it yet won't be able to.")) return;
    setError(null);
    try {
      await api.revokeInvite(pod.id, invite.id);
      reload();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <Page
      title={pod.name}
      eyebrow="Pod"
      action={
        pod.permissions.managePod && (
          <button type="button" className="primary" onClick={() => navigate("/pod/invite")}>
            Invite people
          </button>
        )
      }
    >
      <div className="card stack">
        <p>
          You're the pod's <strong>{ROLE_LABELS[pod.role].toLowerCase()}</strong>. {ROLE_DESCRIPTIONS[pod.role]}
        </p>
        {pod.playerId ? (
          <p>
            You play as <Link to={`/players/${pod.playerId}`}>{pod.playerName}</Link>.
          </p>
        ) : (
          <Link to="/pod/me" className="button secondary">
            Add yourself to the roster
          </Link>
        )}
      </div>

      {data.state === "loading" && <Loading />}
      {data.state === "error" && <Notice onRetry={reload}>{data.message}</Notice>}

      {data.state === "ready" && (
        <section aria-labelledby="members-heading">
          <h2 id="members-heading">Members ({members.length})</h2>
          <ul className="list">
            {members.map((m) => (
              <RowLink
                key={m.userId}
                to={`/pod/members/${m.userId}`}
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
          <Link to="/pod/rename" className="button secondary">
            Rename pod
          </Link>
        </section>
      )}
    </Page>
  );
}
