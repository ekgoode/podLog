import { ROLE_LABELS } from "../../shared/types";
import { Page, RowLink } from "../components/ui";
import { Link } from "../router";
import { podPath, useSession } from "../session";

/** Your pods. With none yet, how to get into one. */
export function PodsPage() {
  const { user, pods } = useSession();

  if (pods.length === 0) {
    return (
      <Page title={`Welcome, ${user.displayName}`}>
        <div className="stack">
          <p>podlog keeps track of your Commander pod: who plays, their decks, and every game. You aren't in a pod yet.</p>
          <div className="card stack">
            <h2>Joining friends?</h2>
            <p>Ask your pod's owner for an invite link, then open it on this device.</p>
          </div>
          <div className="card stack">
            <h2>Starting fresh?</h2>
            <p>Start a pod and invite everyone else. You'll be its owner.</p>
            <Link to="/pods/new" className="button secondary">
              Start a pod
            </Link>
          </div>
          <div className="card stack">
            <h2>Setting podlog up?</h2>
            <p>
              Players and decks added before accounts existed are in a pod with no owner. Claim it with the code from the
              deploy log.
            </p>
            <Link to="/claim" className="button secondary">
              Claim a pod
            </Link>
          </div>
        </div>
      </Page>
    );
  }

  return (
    <Page title="Your pods">
      <ul className="list">
        {pods.map((p) => (
          <RowLink
            key={p.id}
            to={podPath(p.id)}
            title={p.name}
            detail={[ROLE_LABELS[p.role], `${p.memberCount} member${p.memberCount === 1 ? "" : "s"}`, p.playerName && `plays as ${p.playerName}`]
              .filter(Boolean)
              .join(" · ")}
          />
        ))}
      </ul>
      <div className="secondary-actions">
        <Link to="/pods/new" className="button secondary">
          Start a new pod
        </Link>
        <Link to="/claim" className="button secondary">
          Claim a pod with a code
        </Link>
      </div>
    </Page>
  );
}
