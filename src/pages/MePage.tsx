import { useState, type FormEvent } from "react";
import type { Environment } from "../../shared/status";
import { LIMITS, type Deck } from "../../shared/types";
import { DEV_USER_KEY, SIGN_OUT_URL, api, errorMessage } from "../api";
import { Empty, Field, Loading, Notice, Page, RowLink } from "../components/ui";
import { Link } from "../router";
import { useSession } from "../session";
import { useLoad } from "../useLoad";
import { DeckTitle, commanderLine } from "./deckText";

/** Your own things: name, email, your decks, sign out. */
export function MePage({ environment }: { environment: Environment | null }) {
  const { user, setMe } = useSession();
  const [decks, reloadDecks] = useLoad(() => api.myDecks(), []);
  const [name, setName] = useState(user.displayName);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const me = await api.updateMe(name);
      setMe(me);
      setName(me.user.displayName);
      setSaved(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  function signOut() {
    if (environment === "development") {
      localStorage.removeItem(DEV_USER_KEY);
      location.reload();
      return;
    }
    location.href = SIGN_OUT_URL;
  }

  return (
    <Page
      title={user.displayName}
      eyebrow="Me"
      action={
        <button type="button" className="secondary" onClick={signOut}>
          Sign out
        </button>
      }
    >
      <form onSubmit={(e) => void save(e)} noValidate className="card">
        <Field
          label="Your name"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setSaved(false);
          }}
          maxLength={LIMITS.displayName}
          autoComplete="name"
          autoCapitalize="words"
          enterKeyHint="done"
          hint="What your pods see. Your player names in each pod can be different."
          error={error ?? undefined}
        />
        <p className="muted">Signed in as {user.email}</p>
        {name.trim() !== user.displayName && (
          <button type="submit" className="primary" disabled={saving}>
            {saving ? "Saving…" : "Save name"}
          </button>
        )}
        {saved && <p className="muted" role="status">Saved.</p>}
      </form>

      <section aria-labelledby="decks-heading">
        <h2 id="decks-heading">Your decks</h2>
        {decks.state === "loading" && <Loading />}
        {decks.state === "error" && <Notice onRetry={reloadDecks}>{decks.message}</Notice>}
        {decks.state === "ready" && <MyDecks decks={decks.data} />}
      </section>

      <div className="secondary-actions">
        <Link to="/status" className="button secondary">
          App status
        </Link>
      </div>

      {environment === "development" && <DevUserSwitcher email={user.email} />}
    </Page>
  );
}

/** Local development only: act as another test account. */
function DevUserSwitcher({ email }: { email: string }) {
  const [value, setValue] = useState(email);
  return (
    <section aria-labelledby="dev-heading">
      <h2 id="dev-heading">Local testing</h2>
      <form
        className="card"
        onSubmit={(e) => {
          e.preventDefault();
          localStorage.setItem(DEV_USER_KEY, value.trim());
          location.assign("/");
        }}
      >
        <Field label="Act as email" type="email" value={value} onChange={(e) => setValue(e.target.value)} autoCapitalize="none" />
        <button type="submit" className="secondary">
          Switch account
        </button>
        <Notice kind="info">Only on your own computer. Deployed podlog uses Cloudflare Access instead.</Notice>
      </form>
    </section>
  );
}

/** Your decks, which you can play in all your pods. */
function MyDecks({ decks }: { decks: Deck[] }) {
  return (
    <div className="stack">
      {decks.length > 0 ? (
        <ul className="list">
          {decks.map((d) => (
            <RowLink key={d.id} to={`/me/decks/${d.id}`} title={<DeckTitle deck={d} />} detail={commanderLine(d)} />
          ))}
        </ul>
      ) : (
        <Empty>No decks yet. Add them once here and play them in all your pods.</Empty>
      )}
      <Link to="/me/decks/new" className="button secondary">
        Add a deck
      </Link>
    </div>
  );
}
