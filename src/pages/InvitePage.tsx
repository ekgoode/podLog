import { useState } from "react";
import { ROLE_DESCRIPTIONS, ROLE_LABELS } from "../../shared/types";
import { api, errorMessage } from "../api";
import { Loading, Notice, Page } from "../components/ui";
import { navigate } from "../router";
import { useSession } from "../session";
import { useLoad } from "../useLoad";

export function InvitePage({ token }: { token: string }) {
  const { refresh, choosePod } = useSession();
  const [invite] = useLoad(() => api.previewInvite(token), [token]);
  const [error, setError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);

  async function join() {
    setJoining(true);
    setError(null);
    try {
      const { podId } = await api.acceptInvite(token);
      const me = await refresh();
      choosePod(podId);
      const pod = me.pods.find((p) => p.id === podId);
      navigate(pod?.playerId ? "/players" : "/pod/me", { replace: true });
    } catch (err) {
      setError(errorMessage(err));
      setJoining(false);
    }
  }

  const data = invite.state === "ready" ? invite.data : null;

  return (
    <Page
      title={data ? data.podName : "Invite"}
      eyebrow={data ? "You're invited to" : undefined}
      action={
        data && (
          <button type="button" className="primary" onClick={() => void join()} disabled={joining}>
            {data.yourRole ? "Open pod" : joining ? "Joining…" : `Join ${data.podName}`}
          </button>
        )
      }
    >
      {invite.state === "loading" && <Loading />}
      {invite.state === "error" && <Notice>{invite.message}</Notice>}
      {data && (
        <div className="stack">
          {data.yourRole ? (
            <p>You're already in this pod as {ROLE_LABELS[data.yourRole].toLowerCase()}.</p>
          ) : (
            <>
              <p>
                {data.invitedBy ? `${data.invitedBy} invited you` : "You've been invited"} to join as{" "}
                <strong>{ROLE_LABELS[data.role].toLowerCase()}</strong>.
              </p>
              <p className="muted">{ROLE_DESCRIPTIONS[data.role]}</p>
            </>
          )}
          {error && <Notice>{error}</Notice>}
        </div>
      )}
    </Page>
  );
}
