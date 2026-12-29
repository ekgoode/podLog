import { useEffect, useId, useState, type ReactNode } from "react";
import {
  COLORS,
  COLOR_NAMES,
  STATS_RANGES,
  bracketLabel,
  rangeStart,
  rankStandings,
  winRate,
  type ColorCounts,
  type MyStats,
  type Nemesis,
  type PodStats,
  type RecentGame,
  type Standing,
  type StatsRange,
} from "../../shared/types";
import { api, errorMessage } from "../api";
import { ColumnChart, MeterList, Stat, monthLong, monthShort, percent } from "../components/charts";
import { ColorPips, WithPips, colorsLabel } from "../components/commander";
import { Empty, Loading, Notice, Page, RowLink } from "../components/ui";
import { Link, navigate } from "../router";
import { podPath, useSession } from "../session";

const RANGE_KEY = "podlog.statsRange";

function readRange(query: URLSearchParams): StatsRange {
  const r = query.get("range") ?? localStorage.getItem(RANGE_KEY);
  return STATS_RANGES.some((o) => o.value === r) ? (r as StatsRange) : "all";
}

/**
 * Loads stats for the range, keeping the last ones on screen (faded) while
 * new ones load, so switching ranges doesn't make the page jump.
 */
function useStats<T>(load: (from: string | null) => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    load(rangeStart(deps[0] as StatsRange)).then(
      (d) => {
        if (cancelled) return;
        setData(d);
        setLoading(false);
      },
      (err: unknown) => {
        if (cancelled) return;
        setError(errorMessage(err));
        setLoading(false);
      },
    );
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, attempt]);
  return { data, loading, error, retry: () => setAttempt((n) => n + 1) };
}

const DAY = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const DAY_YEAR = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" });
function shortDate(ymd: string) {
  const [y, m, d] = ymd.split("-").map(Number) as [number, number, number];
  const date = new Date(y, m - 1, d);
  return (y === new Date().getFullYear() ? DAY : DAY_YEAR).format(date);
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The Data tab: your stats across all pods, or one pod's. */
export function DataPage({ podId, query }: { podId?: number; query: URLSearchParams }) {
  const { pods } = useSession();
  const range = readRange(query);
  const viewId = useId();
  const pod = podId === undefined ? null : (pods.find((p) => p.id === podId) ?? null);

  const go = (nextPod: number | null, nextRange: StatsRange) => {
    localStorage.setItem(RANGE_KEY, nextRange);
    navigate(`${nextPod === null ? "/data" : `/data/pods/${nextPod}`}${nextRange === "all" ? "" : `?range=${nextRange}`}`, { replace: true });
  };

  if (podId !== undefined && !pod) {
    return (
      <Page title="Data">
        <Notice kind="info">
          You're not in that pod. <Link to="/data">See your own stats</Link>
        </Notice>
      </Page>
    );
  }

  return (
    <Page title={pod ? pod.name : "My stats"} eyebrow="Data">
      <div className="filters">
        <div className="field">
          <label htmlFor={viewId}>Showing</label>
          <select id={viewId} value={pod ? String(pod.id) : ""} onChange={(e) => go(e.target.value ? Number(e.target.value) : null, range)}>
            <option value="">My stats (all pods)</option>
            {pods.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
        <div className="segmented" role="group" aria-label="Time range">
          {STATS_RANGES.map((r) => (
            <button key={r.value} type="button" aria-pressed={range === r.value} onClick={() => go(pod?.id ?? null, r.value)}>
              {r.label}
            </button>
          ))}
        </div>
      </div>
      {pod ? <PodData key={pod.id} podId={pod.id} range={range} /> : <MyData range={range} />}
    </Page>
  );
}

function Frame({ loading, error, retry, empty, children }: { loading: boolean; error: string | null; retry: () => void; empty: boolean; children: ReactNode }) {
  if (error) return <Notice onRetry={retry}>{error}</Notice>;
  if (empty && loading) return <Loading />;
  return (
    <div className={loading ? "stats stats-refreshing" : "stats"} aria-busy={loading}>
      {children}
    </div>
  );
}

// ---------------------------------------------------------------- my stats

function MyData({ range }: { range: StatsRange }) {
  const { data, loading, error, retry } = useStats((from) => api.myStats(from), [range]);
  const { pods } = useSession();
  return (
    <Frame loading={loading} error={error} retry={retry} empty={data === null}>
      {data && (data.games === 0 ? <NoGames mine linked={pods.some((p) => p.playerId !== null)} /> : <MyStatsView stats={data} />)}
    </Frame>
  );
}

function NoGames({ mine, linked = true }: { mine?: boolean; linked?: boolean }) {
  if (mine && !linked)
    return <Empty>Your games show up here once you're linked to a player in a pod. Open a pod's Players & decks and tap your name, then "This is me".</Empty>;
  return <Empty>No finished games in this time range yet.</Empty>;
}

function MyStatsView({ stats }: { stats: MyStats }) {
  const { user } = useSession();
  // Only borrowed decks say whose they are.
  const deckStandings = stats.decks.map((d) => ({ ...d, detail: d.detail === user.displayName ? undefined : `${d.detail}'s deck` }));
  return (
    <>
      <section className="card stat-row" aria-label="Headline numbers">
        <Stat hero label="Win rate" value={percent(winRate(stats))} detail={`${plural(stats.wins, "win")} in ${plural(stats.games, "game")}`} />
        <Stat label="Games" value={String(stats.games)} />
        <Stat label="Draws" value={String(stats.draws)} />
      </section>

      <NemesisCard nemeses={stats.nemeses} />

      <section aria-labelledby="recent-heading">
        <h2 id="recent-heading">Last {stats.recent.length === 1 ? "game" : `${stats.recent.length} games`}</h2>
        <ul className="list">
          {stats.recent.map((g) => (
            <RowLink
              key={g.gameId}
              to={podPath(g.podId, `/games/${g.gameId}`)}
              title={<ResultText game={g} />}
              detail={
                <>
                  {shortDate(g.playedOn)} · {g.podName} ·{" "}
                  <WithPips colors={g.colorIdentity}>{g.deckName}</WithPips>
                  {g.bracket && ` · ${bracketLabel(g.bracket)}`}
                </>
              }
            />
          ))}
        </ul>
      </section>

      <section aria-labelledby="months-heading">
        <h2 id="months-heading">By month</h2>
        <div className="card">
          <ColumnChart
            label="Games per month, with wins"
            legend={["Won", "Other games"]}
            columns={stats.months.map((m) => ({
              key: m.month,
              label: monthShort(m.month),
              description: `${monthLong(m.month)}: ${plural(m.games, "game")}, ${plural(m.wins, "win")}`,
              parts: [m.wins, m.games - m.wins],
            }))}
          />
        </div>
        <ul className="list month-list">
          {[...stats.months].reverse().filter((m) => m.games > 0).map((m) => (
            <li key={m.month} className="row-static">
              <span className="row-text">
                <span className="row-title">{monthLong(m.month)}</span>
                <span className="row-detail">
                  {plural(m.games, "game")} · {plural(m.wins, "win")} ({percent(winRate(m))})
                </span>
                <ColorLine colors={m.colors} />
              </span>
            </li>
          ))}
        </ul>
      </section>

      <ColorWinRates stats={stats} />

      <Leaderboard title="Win rate by deck" label="Your decks by win rate" standings={deckStandings} />
    </>
  );
}

function ResultText({ game }: { game: RecentGame }) {
  if (game.result === "won") return <span className="result-won">Won</span>;
  if (game.result === "draw") return <>Draw</>;
  if (game.result === "out")
    return (
      <>
        Out on turn {game.knockedOutTurn}
        {game.knockedOutByName && ` (by ${game.knockedOutByName})`}
      </>
    );
  return <>Lost</>;
}

function NemesisCard({ nemeses }: { nemeses: Nemesis[] }) {
  if (nemeses.length === 0)
    return (
      <section className="card nemesis" aria-labelledby="nemesis-heading">
        <h2 id="nemesis-heading">Nemesis</h2>
        <p className="muted">Nobody has knocked you out in this time range.</p>
      </section>
    );
  const times = plural(nemeses[0]!.knockouts, "time");
  return (
    <section className="card nemesis" aria-labelledby="nemesis-heading">
      <h2 id="nemesis-heading">{nemeses.length === 1 ? "Nemesis" : "Nemeses (tied)"}</h2>
      <ul className="nemesis-list">
        {nemeses.map((n) => (
          <li key={`${n.name}-${n.pods.map((p) => p.id).join()}`}>
            <span className="nemesis-name">{n.name}</span>
            <span className="muted">{n.pods.map((p) => p.name).join(", ")}</span>
          </li>
        ))}
      </ul>
      <p className="nemesis-count">
        Knocked you out <strong>{times}</strong>
        {nemeses.length > 1 && " each"}
      </p>
    </section>
  );
}

const COLOR_KEYS = [...COLORS, "C", "unknown"] as const;
const COLOR_LABEL: Record<(typeof COLOR_KEYS)[number], string> = { ...COLOR_NAMES, C: "Colorless", unknown: "Colors not known" };

function ColorLine({ colors }: { colors: ColorCounts }) {
  const used = COLOR_KEYS.filter((c) => colors[c] > 0);
  if (used.length === 0) return null;
  return (
    <span className="color-line">
      {used.map((c) => (
        <span key={c} className="color-count">
          {c === "unknown" ? <span className="pip pip-unknown" aria-hidden="true" /> : <ColorPips colors={c === "C" ? "" : c} />}
          <span className="visually-hidden">{COLOR_LABEL[c]}</span> {colors[c]}
        </span>
      ))}
    </span>
  );
}

/** Win rate with each color: decks that include it, or exact color combinations. */
function ColorWinRates({ stats }: { stats: MyStats }) {
  const [exact, setExact] = useState(false);
  const rows = exact
    ? [...stats.byIdentity]
        .sort((a, b) => b.games - a.games || a.colorIdentity.length - b.colorIdentity.length)
        .map((e) => ({
          key: e.colorIdentity || "C",
          name: <WithPips colors={e.colorIdentity}>{colorsLabel(e.colorIdentity)}</WithPips>,
          fraction: e.wins / e.games,
          figure: percent(e.wins / e.games),
          detail: `${e.wins} of ${plural(e.games, "game")}`,
        }))
    : ([...COLORS, "C"] as const)
        .filter((c) => stats.byColor[c].games > 0)
        .map((c) => {
          const { games, wins } = stats.byColor[c];
          return {
            key: c,
            name: <WithPips colors={c === "C" ? "" : c}>{c === "C" ? "Colorless" : `Any ${COLOR_NAMES[c].toLowerCase()}`}</WithPips>,
            fraction: wins / games,
            figure: percent(wins / games),
            detail: `${wins} of ${plural(games, "game")}`,
          };
        });
  return (
    <section aria-labelledby="color-wins-heading">
      <h2 id="color-wins-heading">Win rate by color</h2>
      <div className="card">
        <div className="segmented segmented-2" role="group" aria-label="Group colors by">
          <button type="button" aria-pressed={!exact} onClick={() => setExact(false)}>
            Includes color
          </button>
          <button type="button" aria-pressed={exact} onClick={() => setExact(true)}>
            Exact colors
          </button>
        </div>
        {rows.length > 0 ? (
          <MeterList label={exact ? "Win rate by exact deck colors" : "Win rate with decks that include each color"} rows={rows} />
        ) : (
          <p className="muted">Your decks' colors aren't known yet.</p>
        )}
        <p className="hint">
          {exact
            ? "Each deck counts once, under its exact colors."
            : "A deck counts for every color it has, so a black and green deck shows under both."}
        </p>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- pod stats

function PodData({ podId, range }: { podId: number; range: StatsRange }) {
  const { data, loading, error, retry } = useStats((from) => api.podStats(podId, from), [range, podId]);
  return (
    <Frame loading={loading} error={error} retry={retry} empty={data === null}>
      {data && (data.games === 0 ? <NoGames /> : <PodStatsView podId={podId} stats={data} />)}
    </Frame>
  );
}

function Leaderboard({ title, label, standings, link }: { title: string; label: string; standings: Standing[]; link?: (s: Standing) => string }) {
  const headingId = useId();
  const { ranked, unranked } = rankStandings(standings);
  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId}>{title}</h2>
      <div className="card">
        {ranked.length > 0 ? (
          <MeterList
            label={label}
            rows={ranked.map((s, i) => ({
              key: s.id,
              name: (
                <>
                  <span className="rank">{i + 1}</span>
                  {link ? <Link to={link(s)}>{nameWithPips(s)}</Link> : nameWithPips(s)}
                </>
              ),
              detail: `${s.detail ? `${s.detail} · ` : ""}${s.wins} of ${plural(s.games, "game")}`,
              fraction: s.wins / s.games,
              figure: percent(s.wins / s.games),
            }))}
          />
        ) : (
          <p className="muted">Nobody has played 3 games yet.</p>
        )}
        {unranked.length > 0 && (
          <p className="not-ranked">
            <span className="muted">Not enough games yet: </span>
            {unranked.map((s) => `${s.name} (${s.games})`).join(", ")}
          </p>
        )}
      </div>
    </section>
  );
}

const nameWithPips = (s: Standing) => (s.colorIdentity !== undefined ? <WithPips colors={s.colorIdentity}>{s.name}</WithPips> : s.name);

function PodStatsView({ podId, stats }: { podId: number; stats: PodStats }) {
  const mostPlayed = [...stats.commanders].sort((a, b) => b.games - a.games || a.name.localeCompare(b.name)).slice(0, 5);
  const topPlayed = mostPlayed[0]?.games ?? 1;
  const winTotal = stats.winTypes.reduce((n, w) => n + w.games, 0);
  return (
    <>
      <section className="card stat-row" aria-label="Headline numbers">
        <Stat hero label="Games" value={String(stats.games)} detail={stats.draws ? `${plural(stats.draws, "draw")}` : undefined} />
        <Stat label="Average length" value={stats.averageTurns === null ? "–" : `${Math.round(stats.averageTurns * 10) / 10}`} detail="turns" />
        <Stat label="Players" value={String(stats.players.length)} />
      </section>

      <Leaderboard title="Players" label="Players by win rate" standings={stats.players} link={(s) => podPath(podId, `/players/${s.id}`)} />

      <section aria-labelledby="how-heading">
        <h2 id="how-heading">How games go</h2>
        <div className="stack">
          {winTotal > 0 && (
            <div className="card">
              <h3 className="card-title">How games are won</h3>
              <MeterList
                label="How games are won"
                rows={stats.winTypes.map((w) => ({
                  key: w.name,
                  name: w.name,
                  fraction: w.games / winTotal,
                  figure: String(w.games),
                  detail: percent(w.games / winTotal),
                }))}
              />
            </div>
          )}
          {(stats.longest || stats.shortest) && (
            <ul className="list">
              {stats.longest && (
                <RowLink
                  to={podPath(podId, `/games/${stats.longest.gameId}`)}
                  title={`Longest game: ${plural(stats.longest.turns, "turn")}`}
                  detail={shortDate(stats.longest.playedOn)}
                />
              )}
              {stats.shortest && (
                <RowLink
                  to={podPath(podId, `/games/${stats.shortest.gameId}`)}
                  title={`Shortest game: ${plural(stats.shortest.turns, "turn")}`}
                  detail={shortDate(stats.shortest.playedOn)}
                />
              )}
            </ul>
          )}
          <div className="card">
            <h3 className="card-title">Games per month</h3>
            <ColumnChart
              label="Games per month"
              columns={stats.months.map((m) => ({
                key: m.month,
                label: monthShort(m.month),
                description: `${monthLong(m.month)}: ${plural(m.games, "game")}`,
                parts: [m.games],
              }))}
            />
          </div>
        </div>
      </section>

      <section aria-labelledby="commanders-heading">
        <h2 id="commanders-heading">Commanders</h2>
        <div className="stack">
          <div className="card">
            <h3 className="card-title">Most played</h3>
            <MeterList
              label="Most played commanders"
              rows={mostPlayed.map((c) => ({
                key: c.id,
                name: nameWithPips(c),
                fraction: c.games / topPlayed,
                figure: String(c.games),
              }))}
            />
          </div>
          <Leaderboard title="Most successful" label="Commanders by win rate" standings={stats.commanders} />
        </div>
      </section>
    </>
  );
}
