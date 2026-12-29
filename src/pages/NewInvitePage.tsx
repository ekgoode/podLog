import { useState } from "react";
import { ROLE_DESCRIPTIONS, ROLE_LABELS, type AssignableRole, type CreatedInvite } from "../../shared/types";
import { api, errorMessage } from "../api";
import { Choice, Notice, Page } from "../components/ui";
import { navigate } from "../router";
import { usePod } from "../session";

type Uses = "one" | "many";

export function NewInvitePage() {
  const pod = usePod();
  const [role, setRole] = useState<AssignableRole>("member");
  const [days, setDays] = useState<"1" | "7" | "30">("7");
  const [uses, setUses] = useState<Uses>("one");
  const [created, setCreated] = useState<CreatedInvite | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function create() {
    setBusy(true);
    setError(null);
    try {
      setCreated(await api.createInvite(pod.id, { role, days: Number(days), maxUses: uses === "one" ? 1 : null }));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (!pod.permissions.managePod) {
    return (
      <Page title="Invite people" eyebrow={pod.name} back={{ to: pod.path("/members"), label: "Members" }}>
        <Notice kind="info">Only the pod owner can invite people. Ask them for a link.</Notice>
      </Page>
    );
  }

  if (created) {
    const url = `${location.origin}/invite/${created.token}`;
    const text = `Join ${pod.name} on podlog`;
    const share = async () => {
      setError(null);
      try {
        if (navigator.share) {
          await navigator.share({ title: text, text, url });
        } else {
          await navigator.clipboard.writeText(url);
          setCopied(true);
        }
      } catch (err) {
        // Closing the share sheet isn't an error.
        if ((err as Error).name !== "AbortError") setError(errorMessage(err));
      }
    };
    return (
      <Page
        title="Invite link ready"
        eyebrow={pod.name}
        back={{ to: pod.path("/members"), label: "Members" }}
        action={
          <button type="button" className="primary" onClick={() => void share()}>
            Share link
          </button>
        }
      >
        <div className="share-box">
          <p>
            Send this to {created.maxUses === 1 ? "one person" : "the people you're inviting"}. They'll sign in with their
            email and join as <strong>{ROLE_LABELS[created.role].toLowerCase()}</strong>.
          </p>
          <p className="share-url">{url}</p>
          <button
            type="button"
            className="secondary"
            onClick={() =>
              void navigator.clipboard.writeText(url).then(
                () => setCopied(true),
                () => setError("Couldn't copy. Press and hold the link above to copy it."),
              )
            }
          >
            {copied ? "Copied" : "Copy link"}
          </button>
          <Notice kind="info">This link is only shown now. If you lose it, cancel it on the Pod screen and make a new one.</Notice>
          {error && <Notice>{error}</Notice>}
          <button type="button" className="secondary" onClick={() => navigate(pod.path("/members"))}>
            Done
          </button>
        </div>
      </Page>
    );
  }

  return (
    <Page
      title="Invite people"
      eyebrow={pod.name}
      back={{ to: pod.path("/members"), label: "Members" }}
      action={
        <button type="button" className="primary" onClick={() => void create()} disabled={busy}>
          {busy ? "Making link…" : "Make invite link"}
        </button>
      }
    >
      <div className="stack">
        <Choice
          legend="They join as"
          value={role}
          onChange={setRole}
          options={(["member", "editor"] as const).map((r) => ({ value: r, label: ROLE_LABELS[r], detail: ROLE_DESCRIPTIONS[r] }))}
        />
        <Choice
          legend="Who can use it"
          value={uses}
          onChange={setUses}
          options={[
            { value: "one", label: "One person", detail: "Stops working once someone joins" },
            { value: "many", label: "Anyone with the link", detail: "Good for a group chat" },
          ]}
        />
        <Choice
          legend="Works for"
          value={days}
          onChange={setDays}
          options={[
            { value: "1", label: "1 day" },
            { value: "7", label: "7 days" },
            { value: "30", label: "30 days" },
          ]}
        />
        {error && <Notice>{error}</Notice>}
      </div>
    </Page>
  );
}
