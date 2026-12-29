import { useEffect, useId, useState, type FormEvent } from "react";
import { LIMITS, detectDeckSource, type DeckInput, type Player } from "../../shared/types";
import { ApiRequestError, api, errorMessage } from "../api";
import { Field, Loading, Notice, Page } from "../components/ui";
import { Link, navigate } from "../router";
import { usePod } from "../session";
import { SOURCE_LABELS } from "./deckText";

interface Form {
  ownerId: string;
  name: string;
  commander: string;
  partnerCommander: string;
  url: string;
}

const EMPTY: Form = { ownerId: "", name: "", commander: "", partnerCommander: "", url: "" };

/**
 * Add a deck (no id) or edit one. `from=me` in the query string sends you back
 * to your account afterwards; otherwise you go back to the owner's page.
 */
export function DeckFormPage({ id, query }: { id?: number; query: URLSearchParams }) {
  const editing = id !== undefined;
  const fromMe = query.get("from") === "me";
  const presetOwner = query.get("owner") ?? "";
  const pod = usePod();

  const [players, setPlayers] = useState<Player[] | null>(null);
  const [form, setForm] = useState<Form>({ ...EMPTY, ownerId: presetOwner });
  const [showPartner, setShowPartner] = useState(false);
  const [originalOwner, setOriginalOwner] = useState<number | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<{ message: string; field?: string } | null>(null);
  const [busy, setBusy] = useState<"saving" | "deleting" | null>(null);
  const ownerFieldId = useId();

  useEffect(() => {
    let cancelled = false;
    Promise.all([api.players(pod.id), editing ? api.deck(pod.id, id) : Promise.resolve(null)]).then(
      ([all, deck]) => {
        if (cancelled) return;
        // Members can only pick themselves as the owner (or see who owns it).
        const ps = all.filter((p) => pod.permissions.editDecksOf(p.id) || p.id === deck?.ownerId);
        setPlayers(ps);
        if (deck) {
          setOriginalOwner(deck.ownerId);
          setForm({
            ownerId: String(deck.ownerId),
            name: deck.name,
            commander: deck.commander,
            partnerCommander: deck.partnerCommander ?? "",
            url: deck.url ?? "",
          });
          setShowPartner(deck.partnerCommander !== null);
        } else if (!presetOwner && ps.length === 1) {
          setForm((f) => ({ ...f, ownerId: String(ps[0]!.id) }));
        }
      },
      (err: unknown) => !cancelled && setLoadError(errorMessage(err)),
    );
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing, id, presetOwner, pod.id, pod.role, pod.playerId]);

  function set<K extends keyof Form>(key: K, value: Form[K]) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  function doneTarget(ownerId: number | null) {
    if (fromMe) return "/me";
    return ownerId ? pod.path(`/players/${ownerId}`) : pod.path("/players");
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy("saving");
    setError(null);
    // No source: the server works it out from the link.
    const input: DeckInput = {
      ownerId: Number(form.ownerId),
      name: form.name,
      commander: form.commander,
      partnerCommander: showPartner ? form.partnerCommander : null,
      url: form.url,
    };
    try {
      const deck = editing ? await api.updateDeck(pod.id, id, input) : await api.createDeck(pod.id, input);
      navigate(doneTarget(deck.ownerId), { replace: true });
    } catch (err) {
      setError({ message: errorMessage(err), field: err instanceof ApiRequestError ? err.field : undefined });
      setBusy(null);
    }
  }

  async function remove() {
    if (!editing || !confirm(`Delete ${form.name || "this deck"}? This can't be undone.`)) return;
    setBusy("deleting");
    setError(null);
    try {
      await api.deleteDeck(pod.id, id);
      navigate(doneTarget(originalOwner), { replace: true });
    } catch (err) {
      setError({ message: errorMessage(err) });
      setBusy(null);
    }
  }

  // A member looking at someone else's deck sees it read-only.
  const readOnly = editing && originalOwner !== null && !pod.permissions.editDecksOf(originalOwner);
  const fieldError = (field: string) => (error?.field === field ? error.message : undefined);
  const detected = form.url.trim() ? detectDeckSource(form.url) : null;
  const backOwner = originalOwner ?? (presetOwner ? Number(presetOwner) : null);
  const back = fromMe
    ? { to: "/me", label: "Me" }
    : backOwner
      ? { to: pod.path(`/players/${backOwner}`), label: "Back" }
      : { to: pod.path("/players"), label: "Players" };

  return (
    <Page
      title={readOnly ? form.name || "Deck" : editing ? "Edit deck" : "Add deck"}
      eyebrow={pod.name}
      back={back}
      action={
        players &&
        players.length > 0 &&
        !readOnly && (
          <button type="submit" form="deck-form" className="primary" disabled={busy !== null}>
            {busy === "saving" ? "Saving…" : editing ? "Save" : "Add deck"}
          </button>
        )
      }
    >
      {loadError && <Notice>{loadError}</Notice>}
      {!players && !loadError && <Loading />}
      {players && players.length === 0 && (
        <Notice kind="info">
          {pod.permissions.editRoster ? (
            <>
              Add a player first, then you can give them decks. <Link to={pod.path("/players/new")}>Add a player</Link>
            </>
          ) : (
            <>
              Add yourself to the roster first, then you can add your decks. <Link to={pod.path("/me")}>Add yourself</Link>
            </>
          )}
        </Notice>
      )}
      {readOnly && (
        <Notice kind="info">Only the deck's owner and the pod's editors can change this deck.</Notice>
      )}
      {players && players.length > 0 && (
        <form id="deck-form" onSubmit={(e) => void submit(e)} noValidate>
          <fieldset disabled={readOnly} className="plain">
          <div className="field">
            <label htmlFor={ownerFieldId}>Owner</label>
            <select
              id={ownerFieldId}
              value={form.ownerId}
              onChange={(e) => set("ownerId", e.target.value)}
              required
              aria-invalid={fieldError("ownerId") ? true : undefined}
            >
              <option value="" disabled>
                Choose a player
              </option>
              {players.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            {fieldError("ownerId") && <p className="field-error">{fieldError("ownerId")}</p>}
          </div>

          <Field
            label="Deck name"
            value={form.name}
            onChange={(e) => set("name", e.target.value)}
            maxLength={LIMITS.deckName}
            autoComplete="off"
            autoCapitalize="words"
            required
            error={fieldError("name")}
          />

          <Field
            label="Commander"
            value={form.commander}
            onChange={(e) => set("commander", e.target.value)}
            maxLength={LIMITS.commander}
            autoComplete="off"
            autoCapitalize="words"
            required
            error={fieldError("commander")}
          />

          {showPartner ? (
            <>
              <Field
                label="Partner commander"
                value={form.partnerCommander}
                onChange={(e) => set("partnerCommander", e.target.value)}
                maxLength={LIMITS.commander}
                autoComplete="off"
                autoCapitalize="words"
                error={fieldError("partnerCommander")}
              />
              <button
                type="button"
                className="text-button"
                onClick={() => {
                  setShowPartner(false);
                  set("partnerCommander", "");
                }}
              >
                Remove partner
              </button>
            </>
          ) : (
            !readOnly && (
              <button type="button" className="text-button" onClick={() => setShowPartner(true)}>
                + Add a partner or background
              </button>
            )
          )}

          <Field
            label="Deck link (optional)"
            type="url"
            inputMode="url"
            value={form.url}
            onChange={(e) => set("url", e.target.value)}
            maxLength={LIMITS.url}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            placeholder="https://moxfield.com/decks/…"
            hint={
              form.url.trim()
                ? detected
                  ? `${SOURCE_LABELS[detected]} link`
                  : "Saved as a manual deck with a link"
                : "Paste a Moxfield or Archidekt link"
            }
            error={fieldError("url")}
          />

          </fieldset>
          {error && !error.field && <Notice>{error.message}</Notice>}

          {editing && !readOnly && (
            <section className="secondary-actions" aria-label="Manage deck">
              <button type="button" className="danger" onClick={() => void remove()} disabled={busy !== null}>
                {busy === "deleting" ? "Deleting…" : "Delete deck"}
              </button>
            </section>
          )}
        </form>
      )}
    </Page>
  );
}
