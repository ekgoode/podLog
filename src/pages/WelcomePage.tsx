import { Page } from "../components/ui";
import { Link } from "../router";
import { useSession } from "../session";

/** Shown when you're signed in but not in any pod yet. */
export function WelcomePage() {
  const { user } = useSession();
  return (
    <Page title={`Welcome, ${user.displayName}`}>
      <div className="stack">
        <p>
          podlog keeps track of your Commander pod: who plays, their decks, and (soon) every game. You're signed in, but
          you aren't in a pod yet.
        </p>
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
          <p>Players and decks added before accounts existed are in a pod with no owner. Claim it with the code from the deploy log.</p>
          <Link to="/claim" className="button secondary">
            Claim a pod
          </Link>
        </div>
      </div>
    </Page>
  );
}
