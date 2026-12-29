import { useId, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from "react";
import { Link } from "../router";

export function Page({
  title,
  eyebrow,
  back,
  action,
  children,
}: {
  title: string;
  /** Small line above the title, e.g. the pod's name. */
  eyebrow?: string;
  back?: { to: string; label: string };
  /** The screen's main button, shown at the bottom within thumb reach. */
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <>
      <header className="page-header">
        {back && (
          <Link to={back.to} className="back">
            <span aria-hidden="true">‹</span> {back.label}
          </Link>
        )}
        {eyebrow && <p className="eyebrow">{eyebrow}</p>}
        <h1>{title}</h1>
      </header>
      <main className="content">{children}</main>
      {action && <div className="page-action">{action}</div>}
    </>
  );
}

export function Notice({ kind = "error", children, onRetry }: { kind?: "error" | "info"; children: ReactNode; onRetry?: () => void }) {
  return (
    <div className={`notice notice-${kind}`} role={kind === "error" ? "alert" : "status"}>
      <p>{children}</p>
      {onRetry && (
        <button type="button" className="secondary" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}

/** A pick-one list of large options, for roles and other short choices. */
export function Choice<T extends string>({
  legend,
  value,
  options,
  onChange,
}: {
  legend: string;
  value: T;
  options: { value: T; label: string; detail?: string }[];
  onChange: (value: T) => void;
}) {
  const name = useId();
  return (
    <fieldset className="choice">
      <legend>{legend}</legend>
      {options.map((o) => (
        <label key={o.value} className="choice-option">
          <input type="radio" name={name} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} />
          <span>
            <span className="row-title">{o.label}</span>
            {o.detail && <span className="row-detail">{o.detail}</span>}
          </span>
        </label>
      ))}
    </fieldset>
  );
}

export function Loading() {
  return <p className="muted center">Loading…</p>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

/** A full-width row that opens another screen. */
export function RowLink({ to, title, detail, aside }: { to: string; title: ReactNode; detail?: ReactNode; aside?: ReactNode }) {
  return (
    <li>
      <Link to={to} className="row-link">
        <span className="row-text">
          <span className="row-title">{title}</span>
          {detail && <span className="row-detail">{detail}</span>}
        </span>
        {aside && <span className="row-aside">{aside}</span>}
        <span className="chevron" aria-hidden="true">
          ›
        </span>
      </Link>
    </li>
  );
}

export function Field({
  label,
  hint,
  error,
  ...input
}: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: ReactNode; error?: string }) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(" ") || undefined;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input id={id} aria-invalid={error ? true : undefined} aria-describedby={describedBy} {...input} />
      {hint && (
        <p id={hintId} className="hint">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="field-error">
          {error}
        </p>
      )}
    </div>
  );
}

export function TextArea({ label, hint, error, ...input }: TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string; hint?: ReactNode; error?: string }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <textarea id={id} aria-invalid={error ? true : undefined} rows={3} {...input} />
      {hint && <p className="hint">{hint}</p>}
      {error && <p className="field-error">{error}</p>}
    </div>
  );
}

const TABS = [
  {
    to: "/games",
    label: "Games",
    icon: "M12 3l2.6 5.6 6.1.6-4.6 4.1 1.3 6-5.4-3.2-5.4 3.2 1.3-6-4.6-4.1 6.1-.6z",
    pod: true,
  },
  {
    to: "/players",
    label: "Players",
    icon: "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm-6 9a6 6 0 0 1 12 0M15.5 4.3a3.5 3.5 0 0 1 0 6.4M17.5 14.3A6 6 0 0 1 21 20",
    pod: true,
  },
  {
    to: "/decks",
    label: "Decks",
    icon: "M8 3h9a2 2 0 0 1 2 2v12M5 7h9a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Z",
    pod: true,
  },
  { to: "/pod", label: "Pod", icon: "M4 10.5 12 4l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1Z", pod: true },
  { to: "/account", label: "Account", icon: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 8a7 7 0 0 1 14 0", pod: false },
];

/** Status lives under Account, so its tab lights up there. */
const TAB_ALIASES: Record<string, string> = { "/status": "/account", "/pods/new": "/account", "/claim": "/account" };

export function BottomNav({ path, inPod }: { path: string; inPod: boolean }) {
  const active = TAB_ALIASES[path] ?? path;
  return (
    <nav className="bottom-nav" aria-label="Main">
      {TABS.filter((tab) => inPod || !tab.pod).map((tab) => {
        const current = active === tab.to || active.startsWith(`${tab.to}/`);
        return (
          <Link key={tab.to} to={tab.to} className="tab" aria-current={current ? "page" : undefined}>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d={tab.icon} />
            </svg>
            <span>{tab.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
