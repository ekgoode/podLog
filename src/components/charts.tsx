import { useState, type ReactNode } from "react";

/**
 * Small, dependency-free charts for the Data tab. Colors come from CSS
 * (`--chart-*` in styles.css), chosen and checked for light and dark mode.
 * Every chart here sits next to a list that gives the same numbers in text.
 */

export function percent(fraction: number | null): string {
  return fraction === null ? "–" : `${Math.round(fraction * 100)}%`;
}

const MONTH_SHORT = new Intl.DateTimeFormat(undefined, { month: "short" });
const MONTH_LONG = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" });

const monthDate = (month: string) => {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return new Date(y, m - 1, 1);
};
export const monthShort = (month: string) => MONTH_SHORT.format(monthDate(month));
export const monthLong = (month: string) => MONTH_LONG.format(monthDate(month));

/** A clean top for the axis: 1, 2, 5 or 10 times a power of ten, at least `max`. */
function niceMax(max: number): number {
  if (max <= 4) return Math.max(1, max);
  const p = 10 ** Math.floor(Math.log10(max));
  for (const step of [1, 2, 5, 10]) if (step * p >= max) return step * p;
  return 10 * p;
}

export interface Column {
  key: string;
  label: string;
  /** Read by the tooltip and by screen readers. */
  description: string;
  /** Bottom to top. The first part is the one the chart is about (accent); the rest is context (gray). */
  parts: number[];
}

/**
 * Columns over time, one per month, optionally split into the part that
 * matters (accent, at the bottom) and the rest (gray). Tap or hover a column
 * for its numbers. Shows at most the last `limit` columns.
 */
export function ColumnChart({
  columns,
  label,
  legend,
  limit = 12,
}: {
  columns: Column[];
  label: string;
  /** Names for the parts, when there are two. */
  legend?: [string, string];
  limit?: number;
}) {
  const [active, setActive] = useState<number | null>(null);
  const shown = columns.slice(-limit);
  const top = niceMax(Math.max(0, ...shown.map((c) => c.parts.reduce((a, b) => a + b, 0))));
  // Label every month when there's room, otherwise every other one (always the last).
  const every = shown.length > 8 ? 2 : 1;
  const current = active !== null ? shown[active] : undefined;

  return (
    <figure className="chart" aria-label={label}>
      {legend && (
        <ul className="chart-legend" aria-hidden="true">
          <li>
            <span className="key key-accent" /> {legend[0]}
          </li>
          <li>
            <span className="key key-rest" /> {legend[1]}
          </li>
        </ul>
      )}
      <div className="chart-plot" onPointerLeave={() => setActive(null)}>
        <div className="chart-axis" aria-hidden="true">
          <span>{top}</span>
          <span>{top / 2 === Math.round(top / 2) ? top / 2 : ""}</span>
          <span>0</span>
        </div>
        <ol className="chart-columns">
          {shown.map((c, i) => {
            const total = c.parts.reduce((a, b) => a + b, 0);
            return (
              <li key={c.key} className={active === i ? "active" : undefined}>
                <button
                  type="button"
                  className="chart-hit"
                  aria-label={c.description}
                  onPointerEnter={(e) => e.pointerType === "mouse" && setActive(i)}
                  onFocus={() => setActive(i)}
                  onBlur={() => setActive(null)}
                  onClick={() => setActive(i)}
                >
                  <span className="chart-bar" style={{ height: `${(total / top) * 100}%` }}>
                    {c.parts.map((n, p) =>
                      n > 0 ? <span key={p} className={p === 0 ? "seg seg-accent" : "seg seg-rest"} style={{ flexGrow: n }} /> : null,
                    )}
                  </span>
                </button>
                <span className="chart-x" aria-hidden="true">
                  {(shown.length - 1 - i) % every === 0 ? c.label : ""}
                </span>
              </li>
            );
          })}
        </ol>
      </div>
      <p className="chart-readout" aria-live="polite">
        {current ? current.description : columns.length > limit ? `Last ${limit} months shown. Tap a month for its numbers.` : "Tap a month for its numbers."}
      </p>
    </figure>
  );
}

/** A labelled row with a bar for one fraction, and its figure at the end. */
export interface Meter {
  key: string | number;
  name: ReactNode;
  detail?: ReactNode;
  /** 0 to 1. */
  fraction: number;
  figure: string;
}

/** Rows of name, bar and figure, bars aligned. Used for win rates and shares. */
export function MeterList({ rows, label }: { rows: Meter[]; label: string }) {
  return (
    <ul className="meters" aria-label={label}>
      {rows.map((r) => (
        <li key={r.key}>
          <span className="meter-text">
            <span className="meter-name">{r.name}</span>
            {r.detail && <span className="meter-detail">{r.detail}</span>}
          </span>
          <span className="meter-track" aria-hidden="true">
            {r.fraction > 0 && <span className="meter-fill" style={{ width: `${Math.max(r.fraction * 100, 2)}%` }} />}
          </span>
          <strong className="meter-figure">{r.figure}</strong>
        </li>
      ))}
    </ul>
  );
}

/** One headline number with its label and a line of context. */
export function Stat({ label, value, detail, hero = false }: { label: string; value: string; detail?: ReactNode; hero?: boolean }) {
  return (
    <div className={hero ? "stat stat-hero" : "stat"}>
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
      {detail && <span className="stat-detail">{detail}</span>}
    </div>
  );
}
