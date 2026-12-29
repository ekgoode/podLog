import { useEffect, useState, type FormEvent } from "react";
import { LIMITS } from "../../shared/types";
import { ApiRequestError, api, errorMessage } from "../api";
import { Field, Loading, Notice, Page } from "../components/ui";
import { navigate } from "../router";
import { usePod, useSession } from "../session";

/** Add a player (no id) or rename one. */
export function PlayerFormPage({ id }: { id?: number }) {
  const editing = id !== undefined;
  const pod = usePod();
  const { refresh } = useSession();
  const [name, setName] = useState("");
  const [loaded, setLoaded] = useState(!editing);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<{ message: string; field?: string } | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!editing) return;
    api.player(pod.id, id).then(
      (p) => {
        setName(p.name);
        setLoaded(true);
      },
      (err: unknown) => setLoadError(errorMessage(err)),
    );
  }, [editing, id, pod.id]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const player = editing ? await api.updatePlayer(pod.id, id, { name }) : await api.createPlayer(pod.id, { name });
      if (player.id === pod.playerId) await refresh();
      navigate(pod.path(`/players/${player.id}`), { replace: true });
    } catch (err) {
      setError({ message: errorMessage(err), field: err instanceof ApiRequestError ? err.field : undefined });
      setSaving(false);
    }
  }

  const back = editing ? { to: pod.path(`/players/${id}`), label: "Back" } : { to: pod.path("/players"), label: "Players" };

  return (
    <Page
      title={editing ? "Rename player" : "Add player"}
      eyebrow={pod.name}
      back={back}
      action={
        loaded && (
          <button type="submit" form="player-form" className="primary" disabled={saving}>
            {saving ? "Saving…" : editing ? "Save" : "Add player"}
          </button>
        )
      }
    >
      {loadError && <Notice>{loadError}</Notice>}
      {!loaded && !loadError && <Loading />}
      {loaded && (
        <form id="player-form" onSubmit={(e) => void submit(e)} noValidate>
          <Field
            label="Name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={LIMITS.playerName}
            autoComplete="off"
            autoCapitalize="words"
            enterKeyHint="done"
            required
            autoFocus={!editing}
            error={error?.field === "name" ? error.message : undefined}
          />
          {error && error.field !== "name" && <Notice>{error.message}</Notice>}
        </form>
      )}
    </Page>
  );
}
