import { useConfirm } from "../components/confirm";
import { useEffect, useState } from "react";
import { ROLE_DESCRIPTIONS, ROLE_LABELS, type AssignableRole } from "../../shared/types";
import { api, errorMessage } from "../api";
import { Choice, Loading, Notice, Page } from "../components/ui";
import { Link, navigate } from "../router";
import { usePod, useSession } from "../session";
import { useLoad } from "../useLoad";

const ASSIGNABLE: AssignableRole[] = ["editor", "member"];

export function MemberPage({ userId }: { userId: number }) {
  const ask = useConfirm();
  const pod = usePod();
  const { user, refresh } = useSession();
  const [members, reload] = useLoad(() => api.members(pod.id), [pod.id]);
  const member = members.state === "ready" ? members.data.find((m) => m.userId === userId) : undefined;
  const [role, setRole] = useState<AssignableRole>("member");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (member && member.role !== "owner") setRole(member.role);
  }, [member]);

  const isSelf = userId === user.id;
  const canChange = pod.permissions.managePod && member !== undefined && member.role !== "owner";

  async function run(work: () => Promise<unknown>, after: () => void) {
    setBusy(true);
    setError(null);
    try {
      await work();
      after();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!member) return;
    const ok = await ask(
      isSelf
        ? {
            title: `Leave ${pod.name}?`,
            body: <p>You'll need a new invite link to come back. Your player and games stay.</p>,
            action: `Leave ${pod.name}`,
          }
        : {
            title: `Remove ${member.displayName}?`,
            body: <p>They lose access to {pod.name}. Their player and games stay on the roster.</p>,
            action: `Remove ${member.displayName}`,
          },
    );
    if (!ok) return;
    void run(
      () => api.removeMember(pod.id, userId),
      () => {
        if (isSelf) void refresh().then(() => navigate("/", { replace: true }));
        else navigate(pod.path("/members"), { replace: true });
      },
    );
  }

  return (
    <Page
      title={member?.displayName ?? "Member"}
      eyebrow={pod.name}
      back={{ to: pod.path("/members"), label: "Members" }}
      action={
        canChange &&
        member.role !== role && (
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={() => void run(() => api.setRole(pod.id, userId, role), reload)}
          >
            {busy ? "Saving…" : `Make ${member.displayName} ${ROLE_LABELS[role].toLowerCase()}`}
          </button>
        )
      }
    >
      {members.state === "loading" && <Loading />}
      {members.state === "error" && <Notice onRetry={reload}>{members.message}</Notice>}
      {members.state === "ready" && !member && <Notice>This person isn't in the pod any more.</Notice>}
      {member && (
        <div className="stack">
          <div className="card stack">
            <p>
              <strong>{ROLE_LABELS[member.role]}.</strong> {ROLE_DESCRIPTIONS[member.role]}
            </p>
            {member.email && <p className="muted">{member.email}</p>}
            <p>
              {member.playerId ? (
                <>
                  Plays as <Link to={pod.path(`/players/${member.playerId}`)}>{member.playerName}</Link>.
                </>
              ) : (
                "Not on the roster yet."
              )}
            </p>
          </div>

          {canChange && (
            <Choice
              legend="Role"
              value={role}
              onChange={setRole}
              options={ASSIGNABLE.map((r) => ({ value: r, label: ROLE_LABELS[r], detail: ROLE_DESCRIPTIONS[r] }))}
            />
          )}

          {error && <Notice>{error}</Notice>}

          {member.role !== "owner" && (isSelf || pod.permissions.managePod) && (
            <section className="secondary-actions" aria-label="Membership">
              <button type="button" className="danger" disabled={busy} onClick={() => void remove()}>
                {isSelf ? `Leave ${pod.name}` : `Remove from pod`}
              </button>
            </section>
          )}
        </div>
      )}
    </Page>
  );
}
