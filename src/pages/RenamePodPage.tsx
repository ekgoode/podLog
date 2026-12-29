import { useState, type FormEvent } from "react";
import { LIMITS } from "../../shared/types";
import { api, errorMessage } from "../api";
import { Field, Notice, Page } from "../components/ui";
import { navigate } from "../router";
import { usePod, useSession } from "../session";

export function RenamePodPage() {
  const pod = usePod();
  const { refresh } = useSession();
  const [name, setName] = useState(pod.name);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await api.renamePod(pod.id, name);
      await refresh();
      navigate(pod.path("/members"), { replace: true });
    } catch (err) {
      setError(errorMessage(err));
      setSaving(false);
    }
  }

  return (
    <Page
      title="Rename pod"
      back={{ to: pod.path("/members"), label: "Members" }}
      action={
        pod.permissions.managePod && (
          <button type="submit" form="rename-form" className="primary" disabled={saving}>
            {saving ? "Saving…" : "Save"}
          </button>
        )
      }
    >
      {pod.permissions.managePod ? (
        <form id="rename-form" onSubmit={(e) => void submit(e)} noValidate>
          <Field
            label="Pod name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={LIMITS.podName}
            autoComplete="off"
            autoCapitalize="words"
            enterKeyHint="done"
            required
            error={error ?? undefined}
          />
        </form>
      ) : (
        <Notice kind="info">Only the pod owner can rename it.</Notice>
      )}
    </Page>
  );
}
