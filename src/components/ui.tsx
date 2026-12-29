import { useId, type InputHTMLAttributes, type ReactNode } from "react";
import { Link } from "../router";

export function Page({
  title,
  back,
  action,
  children,
}: {
  title: string;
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

const TABS = [
  { to: "/players", label: "Players", icon: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 8a7 7 0 0 1 14 0" },
  { to: "/decks", label: "Decks", icon: "M8 3h9a2 2 0 0 1 2 2v12M5 7h9a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Z" },
  { to: "/status", label: "Status", icon: "M3 12h4l3-8 4 16 3-8h4" },
];

export function BottomNav({ path }: { path: string }) {
  return (
    <nav className="bottom-nav" aria-label="Main">
      {TABS.map((tab) => {
        const current = path === tab.to || path.startsWith(`${tab.to}/`);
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
