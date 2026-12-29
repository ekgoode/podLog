import { ROLE_DESCRIPTIONS, ROLE_LABELS } from "../../shared/types";
import { api } from "../api";
import { Loading, Notice, Page, RowLink } from "../components/ui";
import { Link, navigate } from "../router";
import { usePod } from "../session";
import { useLoad } from "../useLoad";
import { formatDate, gameDetail, resultTitle } from "./gameText";

const RECENT = 3;

/** A pod's home: start or continue a game, and get to its players and members. */
export function PodHomePage() {
  const pod = usePod();
  const [data, reload] = useLoad(() => Promise.all([api.games(pod.id), api.players(pod.id)]), [pod.id]);

  const games = data.state === "ready" ? data.data[0] : [];
  const players = data.state === "ready" ? data.data[1] : [];
  const live = games.filter((g) => g.status === "in_progress");
  const recent = games.filter((g) => g.status === "finished").slice(0, RECENT);

  const action = pod.permissions.editGames ? (
    <button type="button" className="primary" onClick={() => navigate(pod.path("/games/new"))}>
      Log a game
    </button>
  ) : pod.playerId === null ? (
    <button type="button" className="primary" onClick={() => navigate(pod.path("/me"))}>
      Add yourself to the roster
    </button>
  ) : null;

  return (
    <Page title={pod.name} back={{ to: "/pods", label: "Pods" }} action={action}>
      <div className="stack">
        <div className="card stack">
          <p>
            You're the pod's <strong>{ROLE_LABELS[pod.role].toLowerCase()}</strong>. {ROLE_DESCRIPTIONS[pod.role]}
          </p>
          {pod.playerId ? (
            <p>
              You play as <Link to={pod.path(`/players/${pod.playerId}`)}>{pod.playerName}</Link>.
            </p>
          ) : (
            <Link to={pod.path("/me")} className="button secondary">
              Which player are you?
            </Link>
          )}
        </div>

        {data.state === "loading" && <Loading />}
        {data.state === "error" && <Notice onRetry={reload}>{data.message}</Notice>}

        {live.length > 0 && (
          <section aria-labelledby="live-heading">
            <h2 id="live-heading">Being played</h2>
            <ul className="list">
              {live.map((g) => (
                <RowLink
                  key={g.id}
                  to={pod.path(`/games/${g.id}`)}
                  title={
                    <>
                      {g.playerNames.join(", ")}
                      <span className="pill pill-live">Live</span>
                    </>
                  }
                  detail={`Started ${formatDate(g.playedOn)}`}
                />
              ))}
            </ul>
          </section>
        )}

        <section aria-labelledby="pod-menu-heading">
          <h2 id="pod-menu-heading" className="visually-hidden">
            In this pod
          </h2>
          <ul className="list">
            <RowLink
              to={pod.path("/games")}
              title="Games"
              detail={recent[0] ? `Last: ${resultTitle(recent[0])}, ${formatDate(recent[0].playedOn)}` : undefined}
              aside={data.state === "ready" ? String(games.length) : undefined}
            />
            <RowLink
              to={pod.path("/players")}
              title="Players & decks"
              aside={data.state === "ready" ? String(players.length) : undefined}
            />
            <RowLink
              to={pod.path("/members")}
              title={pod.permissions.managePod ? "Members & invites" : "Members"}
              aside={String(pod.memberCount)}
            />
          </ul>
        </section>

        {recent.length > 0 && (
          <section aria-labelledby="recent-heading">
            <h2 id="recent-heading">Recent games</h2>
            <ul className="list">
              {recent.map((g) => (
                <RowLink
                  key={g.id}
                  to={pod.path(`/games/${g.id}`)}
                  title={resultTitle(g)}
                  detail={[formatDate(g.playedOn), gameDetail(g)].filter(Boolean).join(" · ")}
                />
              ))}
            </ul>
          </section>
        )}

        <section aria-labelledby="backup-heading">
          <h2 id="backup-heading">Backup</h2>
          <p className="muted">
            Download this pod's games, players and decks as spreadsheets. They open in Numbers or Excel, and on an
            iPad or iPhone they're saved in Files, under Downloads.
          </p>
          {/* Plain links: the browser downloads the files, signed in as usual. */}
          <div className="secondary-actions">
            <a className="button secondary" href={`/api/pods/${pod.id}/export/games.csv`} download>
              Download games
            </a>
            <a className="button secondary" href={`/api/pods/${pod.id}/export/decks.csv`} download>
              Download players &amp; decks
            </a>
          </div>
        </section>
      </div>
    </Page>
  );
}
