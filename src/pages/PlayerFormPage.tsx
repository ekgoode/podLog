import { useEffect, useState, type FormEvent } from "react";
import { LIMITS } from "../../shared/types";
import { ApiRequestError, api, errorMessage } from "../api";
import { Field, Loading, Notice, Page } from "../components/ui";
import { navigate } from "../router";

/** Add a player (no id) or rename one. */
export function PlayerFormPage({ id }: { id?: number }) {
  const editing = id !== undefined;
  const [name, setName] = useState("");
  const [loaded, setLoaded] = useState(!editing);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<{ message: string; field?: string } | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!editing) return;
    api.player(id).then(
      (p) => {
        setName(p.name);
        setLoaded(true);
      },
      (err: unknown) => setLoadError(errorMessage(err)),
    );
  }, [editing, id]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const player = editing ? await api.updatePlayer(id, { name }) : await api.createPlayer({ name });
      navigate(`/players/${player.id}`, { replace: true });
    } catch (err) {
      setError({ message: errorMessage(err), field: err instanceof ApiRequestError ? err.field : undefined });
      setSaving(false);
    }
  }

  const back = editing ? { to: `/players/${id}`, label: "Back" } : { to: "/players", label: "Players" };

  return (
    <Page
      title={editing ? "Rename player" : "Add player"}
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
