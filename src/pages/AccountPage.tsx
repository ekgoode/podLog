import { useState, type FormEvent } from "react";
import type { Environment } from "../../shared/status";
import { LIMITS, ROLE_LABELS } from "../../shared/types";
import { DEV_USER_KEY, SIGN_OUT_URL, api, errorMessage } from "../api";
import { Field, Notice, Page } from "../components/ui";
import { Link, navigate } from "../router";
import { useSession } from "../session";

/** Your own account: name, email, your pods, sign out. */
export function AccountPage({ environment }: { environment: Environment | null }) {
  const { user, pods, pod: current, choosePod, setMe } = useSession();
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
      title="Account"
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

      <section aria-labelledby="pods-heading">
        <h2 id="pods-heading">Your pods</h2>
        {pods.length === 0 ? (
          <p className="empty">You're not in a pod yet.</p>
        ) : (
          <ul className="list">
            {pods.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  className="row-link row-button"
                  onClick={() => {
                    choosePod(p.id);
                    navigate("/players");
                  }}
                >
                  <span className="row-text">
                    <span className="row-title">
                      {p.name}
                      {p.id === current?.id && <span className="badge">Current</span>}
                    </span>
                    <span className="row-detail">
                      {ROLE_LABELS[p.role]} · {p.memberCount} member{p.memberCount === 1 ? "" : "s"}
                      {p.playerName ? ` · plays as ${p.playerName}` : ""}
                    </span>
                  </span>
                  <span className="chevron" aria-hidden="true">
                    ›
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="secondary-actions">
          <Link to="/pods/new" className="button secondary">
            Start a new pod
          </Link>
          <Link to="/claim" className="button secondary">
            Claim a pod with a code
          </Link>
          <Link to="/status" className="button secondary">
            App status
          </Link>
        </div>
      </section>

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
