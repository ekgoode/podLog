import { useState, type FormEvent } from "react";
import { LIMITS } from "../../shared/types";
import { ApiRequestError, api, errorMessage } from "../api";
import { Field, Notice, Page } from "../components/ui";
import { navigate } from "../router";
import { useSession } from "../session";

export function NewPodPage() {
  const { pods, refresh, choosePod } = useSession();
  const [name, setName] = useState("");
  const [error, setError] = useState<{ message: string; field?: string } | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const pod = await api.createPod(name);
      await refresh();
      choosePod(pod.id);
      navigate("/pod", { replace: true });
    } catch (err) {
      setError({ message: errorMessage(err), field: err instanceof ApiRequestError ? err.field : undefined });
      setSaving(false);
    }
  }

  return (
    <Page
      title="Start a pod"
      back={pods.length > 0 ? { to: "/account", label: "Account" } : { to: "/", label: "Back" }}
      action={
        <button type="submit" form="pod-form" className="primary" disabled={saving}>
          {saving ? "Starting…" : "Start pod"}
        </button>
      }
    >
      <form id="pod-form" onSubmit={(e) => void submit(e)} noValidate>
        <Field
          label="Pod name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={LIMITS.podName}
          autoComplete="off"
          autoCapitalize="words"
          enterKeyHint="done"
          placeholder="Friday Night Commander"
          required
          autoFocus
          hint="You'll be the owner, and you're added as its first player."
          error={error?.field === "name" ? error.message : undefined}
        />
        {error && error.field !== "name" && <Notice>{error.message}</Notice>}
      </form>
    </Page>
  );
}
