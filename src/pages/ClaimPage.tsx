import { useState, type FormEvent } from "react";
import { ApiRequestError, api, errorMessage } from "../api";
import { Field, Notice, Page } from "../components/ui";
import { navigate } from "../router";
import { useSession } from "../session";

/** Take ownership of a pod that has no owner, with the code from the build log. */
export function ClaimPage() {
  const { pods, refresh, choosePod } = useSession();
  const [code, setCode] = useState("");
  const [error, setError] = useState<{ message: string; field?: string } | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const pod = await api.claimPod(code);
      await refresh();
      choosePod(pod.id);
      navigate("/pod/me", { replace: true });
    } catch (err) {
      setError({ message: errorMessage(err), field: err instanceof ApiRequestError ? err.field : undefined });
      setSaving(false);
    }
  }

  return (
    <Page
      title="Claim a pod"
      back={pods.length > 0 ? { to: "/account", label: "Account" } : { to: "/", label: "Back" }}
      action={
        <button type="submit" form="claim-form" className="primary" disabled={saving}>
          {saving ? "Claiming…" : "Claim pod"}
        </button>
      }
    >
      <form id="claim-form" onSubmit={(e) => void submit(e)} noValidate>
        <p>
          Each deploy prints a claim code for any pod with no owner. In the Cloudflare dashboard, open the podlog Worker,
          then <strong>Deployments</strong> (or <strong>Builds</strong>), open the latest build, and look near the end of
          the log for <em>has no owner yet</em>.
        </p>
        <Field
          label="Claim code"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          autoComplete="one-time-code"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="done"
          placeholder="XXXX-XXXX-XXXX-XXXX"
          required
          error={error?.field === "code" ? error.message : undefined}
        />
        {error && error.field !== "code" && <Notice>{error.message}</Notice>}
      </form>
    </Page>
  );
}
