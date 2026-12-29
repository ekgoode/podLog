import { useConfirm } from "../components/confirm";
import { useEffect, useId, useState, type FormEvent, type ReactNode } from "react";
import { BRACKETS, LIMITS, combineColors, detectDeckSource, type Bracket, type Deck, type DeckInput, type Player } from "../../shared/types";
import { ApiRequestError, api, errorMessage } from "../api";
import { ColorPips, CommanderField, colorsLabel } from "../components/commander";
import { Field, Loading, Notice, Page } from "../components/ui";
import { Link, navigate } from "../router";
import { usePod, useSession } from "../session";
import { SOURCE_LABELS } from "./deckText";

interface Form {
  name: string;
  commander: string;
  partnerCommander: string;
  url: string;
  /** "" for not set. */
  bracket: Bracket | "";
}

const EMPTY: Form = { name: "", commander: "", partnerCommander: "", url: "", bracket: "" };

function formFor(deck: Deck): Form {
  return {
    name: deck.name,
    commander: deck.commander,
    partnerCommander: deck.partnerCommander ?? "",
    url: deck.url ?? "",
    bracket: deck.bracket ?? "",
  };
}

type Saved = Pick<Deck, "commander" | "partnerCommander" | "colorIdentity" | "commanderStatus">;

/**
 * The deck fields: name, commander (with suggestions), partner, link. Shows
 * the deck's colors as commanders are picked. `onSave` gets the input; an
 * error it throws is shown next to its field.
 */
function DeckEditor({
  formId,
  initial,
  saved,
  readOnly,
  before,
  onSave,
  onDelete,
  onSaving,
}: {
  formId: string;
  initial: Form;
  /** The saved deck, to show its colors until the commanders change. */
  saved: Saved | null;
  readOnly: boolean;
  /** Fields above the deck's own (the pod form's owner picker). */
  before?: ReactNode;
  onSave: (input: DeckInput) => Promise<void>;
  onDelete?: () => Promise<void>;
  /** Told when saving starts and stops, for the save button. */
  onSaving: (saving: boolean) => void;
}) {
  const ask = useConfirm();
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<Form>(initial);
  const [showPartner, setShowPartner] = useState(initial.partnerCommander !== "");
  const [error, setError] = useState<{ message: string; field?: string } | null>(null);
  const [deleting, setDeleting] = useState(false);
  // Colors of commanders picked from the suggestions, by name.
  const [picked, setPicked] = useState<Record<string, string>>({});

  function set<K extends keyof Form>(key: K, value: Form[K]) {
    setForm((f) => ({ ...f, [key]: value }));
    // An error about a field goes away once you change it.
    setError((e) => (e?.field === key ? null : e));
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    onSaving(true);
    setError(null);
    // No source: the server works it out from the link.
    try {
      await onSave({
        name: form.name,
        commander: form.commander,
        partnerCommander: showPartner ? form.partnerCommander : null,
        url: form.url,
        bracket: form.bracket || null,
      });
    } catch (err) {
      setError({ message: errorMessage(err), field: err instanceof ApiRequestError ? err.field : undefined });
      setSaving(false);
      onSaving(false);
    }
  }

  async function remove() {
    if (!onDelete) return;
    const ok = await ask({ title: `Delete ${form.name || "this deck"}?`, body: <p>This can't be undone.</p>, action: "Delete deck" });
    if (!ok) return;
    setDeleting(true);
    setError(null);
    try {
      await onDelete();
    } catch (err) {
      setError({ message: errorMessage(err) });
      setDeleting(false);
    }
  }

  const fieldError = (field: string) => (error?.field === field ? error.message : undefined);
  const detected = form.url.trim() ? detectDeckSource(form.url) : null;
  const partnerName = showPartner ? form.partnerCommander.trim() : "";
  const unchanged = saved !== null && saved.commander === form.commander.trim() && (saved.partnerCommander ?? "") === partnerName;
  const pickedMain = picked[form.commander.trim()];
  const pickedPartner = partnerName ? picked[partnerName] : "";
  const colors = unchanged
    ? saved.colorIdentity
    : pickedMain !== undefined && pickedPartner !== undefined
      ? combineColors(pickedMain, pickedPartner)
      : null;
  const pick = (card: { name: string; colorIdentity: string }) => setPicked((p) => ({ ...p, [card.name]: card.colorIdentity }));

  return (
    <form id={formId} onSubmit={(e) => void submit(e)} noValidate>
      <fieldset disabled={readOnly} className="plain">
        {before}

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

        {unchanged && saved.commanderStatus === "not_found" && !readOnly && (
          <Notice kind="info">
            This commander name doesn't match a card. Pick the right one from the suggestions to save the deck.
          </Notice>
        )}

        <CommanderField
          label="Commander"
          value={form.commander}
          onChange={(v) => set("commander", v)}
          onPick={pick}
          required
          readOnly={readOnly}
          error={fieldError("commander")}
        />

        {showPartner ? (
          <>
            <CommanderField
              label="Partner or background"
              value={form.partnerCommander}
              onChange={(v) => set("partnerCommander", v)}
              onPick={pick}
              partner
              readOnly={readOnly}
              error={fieldError("partnerCommander")}
            />
            {!readOnly && (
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
            )}
          </>
        ) : (
          !readOnly && (
            <button type="button" className="text-button" onClick={() => setShowPartner(true)}>
              + Add a partner or background
            </button>
          )
        )}

        {colors !== null && (
          <p className="deck-colors">
            Deck colors: <ColorPips colors={colors} /> <span>{colorsLabel(colors)}</span>
          </p>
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

        <fieldset className="bracket-field" aria-describedby={`${formId}-bracket-hint`}>
          <legend>Bracket (optional)</legend>
          <div className="bracket-options">
            {(["", ...BRACKETS] as const).map((b) => (
              <label key={b || "none"} className="bracket-option">
                <input
                  type="radio"
                  name={`${formId}-bracket`}
                  value={b}
                  checked={form.bracket === b}
                  onChange={() => set("bracket", b)}
                />
                <span>{b === "" ? "Not set" : b === "cedh" ? "cEDH" : b}</span>
              </label>
            ))}
          </div>
          <p id={`${formId}-bracket-hint`} className="hint">
            A game's bracket is the most common bracket among its decks.
          </p>
          {fieldError("bracket") && <p className="field-error">{fieldError("bracket")}</p>}
        </fieldset>
      </fieldset>
      {error && !error.field && <Notice>{error.message}</Notice>}

      {onDelete && !readOnly && (
        <section className="secondary-actions" aria-label="Manage deck">
          <button type="button" className="danger" onClick={() => void remove()} disabled={deleting}>
            {deleting ? "Deleting…" : "Delete deck"}
          </button>
        </section>
      )}
    </form>
  );
}

function SaveButton({ formId, label, saving }: { formId: string; label: string; saving: boolean }) {
  return (
    <button type="submit" form={formId} className="primary" disabled={saving}>
      {saving ? "Saving…" : label}
    </button>
  );
}

/** Add one of your own decks (no id) or edit one. Your decks go with you to every pod. */
export function MyDeckFormPage({ id }: { id?: number }) {
  const editing = id !== undefined;
  const formId = useId();
  const [deck, setDeck] = useState<Deck | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!editing) return;
    let cancelled = false;
    api.myDeck(id).then(
      (d) => !cancelled && setDeck(d),
      (err: unknown) => !cancelled && setLoadError(errorMessage(err)),
    );
    return () => {
      cancelled = true;
    };
  }, [editing, id]);

  const ready = !editing || deck !== null;
  return (
    <Page
      title={editing ? "Edit deck" : "Add deck"}
      eyebrow="Your decks"
      back={{ to: "/me", label: "Me" }}
      action={ready && <SaveButton formId={formId} label={editing ? "Save" : "Add deck"} saving={saving} />}
    >
      {loadError && <Notice>{loadError}</Notice>}
      {!ready && !loadError && <Loading />}
      {ready && (
        <div className="stack">
          {!editing && <p className="hint">Add it once and play it in all your pods.</p>}
          <DeckEditor
            key={deck?.id ?? "new"}
            formId={formId}
            initial={deck ? formFor(deck) : EMPTY}
            saved={deck}
            readOnly={false}
            onSaving={setSaving}
            onSave={async (input) => {
              await (editing ? api.updateMyDeck(id, input) : api.createMyDeck(input));
              navigate("/me", { replace: true });
            }}
            onDelete={
              editing
                ? async () => {
                    await api.deleteMyDeck(id);
                    navigate("/me", { replace: true });
                  }
                : undefined
            }
          />
        </div>
      )}
    </Page>
  );
}

/**
 * A deck seen from a pod. Editors add and edit decks for players without an
 * account here. Other people's own decks show read-only; yours open in Me.
 * `owner` in the query string picks the player for a new deck.
 */
export function PodDeckPage({ id, query }: { id?: number; query: URLSearchParams }) {
  const editing = id !== undefined;
  const pod = usePod();
  const { user } = useSession();
  const formId = useId();
  const ownerFieldId = useId();
  const [players, setPlayers] = useState<Player[] | null>(null);
  const [deck, setDeck] = useState<Deck | null>(null);
  const [playerId, setPlayerId] = useState(query.get("owner") ?? "");
  const [ownerError, setOwnerError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    Promise.all([api.players(pod.id), editing ? api.deck(pod.id, id) : Promise.resolve(null)]).then(
      ([all, d]) => {
        if (cancelled) return;
        // Your own deck: edit it where it lives.
        if (d && d.ownerUserId === user.id) return navigate(`/me/decks/${d.id}`, { replace: true });
        setPlayers(all);
        setDeck(d);
        if (d?.playerId) setPlayerId(String(d.playerId));
        else if (!d && !query.get("owner")) {
          const noAccount = all.filter((p) => p.userId === null);
          if (noAccount.length === 1) setPlayerId(String(noAccount[0]!.id));
        }
      },
      (err: unknown) => !cancelled && setLoadError(errorMessage(err)),
    );
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing, id, pod.id, user.id]);

  const accountDeck = deck !== null && deck.ownerUserId !== null;
  const canEdit = pod.permissions.editPodDecks && !accountDeck;
  const owners = players?.filter((p) => p.userId === null) ?? [];
  const backTo = deck?.playerId ?? (playerId ? Number(playerId) : null);
  const back = backTo ? { to: pod.path(`/players/${backTo}`), label: "Back" } : { to: pod.path("/players"), label: "Players" };
  const done = (pid: number | null) => navigate(pid ? pod.path(`/players/${pid}`) : pod.path("/players"), { replace: true });

  let content: ReactNode;
  if (loadError) content = <Notice>{loadError}</Notice>;
  else if (!players) content = <Loading />;
  else if (!editing && !canEdit)
    content = (
      <Notice kind="info">
        Only the pod's editors add decks for players without an account. <Link to="/me/decks/new">Add one of your own</Link>
      </Notice>
    );
  else if (!editing && owners.length === 0)
    content = (
      <Notice kind="info">
        Everyone on the roster has an account, so they add their own decks. <Link to="/me/decks/new">Add one of yours</Link>
      </Notice>
    );
  else
    content = (
      <div className="stack">
        {deck && accountDeck && (
          <Notice kind="info">
            This is {deck.ownerName}'s own deck. Only {deck.ownerName} can change it.
          </Notice>
        )}
        {deck && !accountDeck && !canEdit && <Notice kind="info">Only the pod's editors can change this deck.</Notice>}
        <DeckEditor
          key={deck?.id ?? "new"}
          formId={formId}
          initial={deck ? formFor(deck) : EMPTY}
          saved={deck}
          readOnly={!canEdit}
          onSaving={setSaving}
          before={
            !accountDeck && (
              <div className="field">
                <label htmlFor={ownerFieldId}>Whose deck</label>
                <select
                  id={ownerFieldId}
                  value={playerId}
                  onChange={(e) => {
                    setPlayerId(e.target.value);
                    setOwnerError(null);
                  }}
                  required
                  aria-invalid={ownerError ? true : undefined}
                >
                  <option value="" disabled>
                    Choose a player
                  </option>
                  {owners.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                {canEdit && <p className="hint">Players with an account add their own decks.</p>}
                {ownerError && <p className="field-error">{ownerError}</p>}
              </div>
            )
          }
          onSave={async (input) => {
            const withOwner = { ...input, playerId: Number(playerId) };
            try {
              const saved = editing ? await api.updateDeck(pod.id, id, withOwner) : await api.createDeck(pod.id, withOwner);
              done(saved.playerId);
            } catch (err) {
              if (err instanceof ApiRequestError && err.field === "playerId") setOwnerError(err.message);
              throw err;
            }
          }}
          onDelete={
            editing
              ? async () => {
                  await api.deleteDeck(pod.id, id);
                  done(deck?.playerId ?? null);
                }
              : undefined
          }
        />
      </div>
    );

  return (
    <Page
      title={!canEdit && deck ? deck.name : editing ? "Edit deck" : "Add deck"}
      eyebrow={pod.name}
      back={back}
      action={players && canEdit && (editing || owners.length > 0) && <SaveButton formId={formId} label={editing ? "Save" : "Add deck"} saving={saving} />}
    >
      {content}
    </Page>
  );
}
