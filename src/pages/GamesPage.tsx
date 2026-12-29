import type { GameSummary } from "../../shared/types";
import { api } from "../api";
import { Empty, Loading, Notice, Page, RowLink } from "../components/ui";
import { navigate } from "../router";
import { usePod } from "../session";
import { useLoad } from "../useLoad";
import { formatDate, gameDetail, resultTitle } from "./gameText";

export function GamesPage() {
  const pod = usePod();
  const [games, reload] = useLoad(() => api.games(pod.id), [pod.id]);

  // Newest first from the API, so date groups come out in order.
  const groups: { date: string; games: GameSummary[] }[] = [];
  if (games.state === "ready") {
    for (const g of games.data) {
      const last = groups.at(-1);
      if (last && last.date === g.playedOn) last.games.push(g);
      else groups.push({ date: g.playedOn, games: [g] });
    }
  }

  return (
    <Page
      title="Games"
      eyebrow={pod.name}
      back={{ to: pod.path(""), label: "Pod" }}
      action={
        pod.permissions.editGames && (
          <button type="button" className="primary" onClick={() => navigate(pod.path("/games/new"))}>
            Log a game
          </button>
        )
      }
    >
      {games.state === "loading" && <Loading />}
      {games.state === "error" && <Notice onRetry={reload}>{games.message}</Notice>}
      {games.state === "ready" && groups.length === 0 && (
        <Empty>
          No games yet.{" "}
          {pod.permissions.editGames ? "Start one when you sit down to play, or log one you've finished." : "Editors and the owner log games."}
        </Empty>
      )}
      {groups.map((group) => (
        <section key={group.date} aria-label={formatDate(group.date)}>
          <h2>{formatDate(group.date)}</h2>
          <ul className="list">
            {group.games.map((g) => (
              <RowLink
                key={g.id}
                to={pod.path(`/games/${g.id}`)}
                title={
                  <>
                    {resultTitle(g)}
                    {g.status === "in_progress" && <span className="pill pill-live">Live</span>}
                  </>
                }
                detail={[g.playerNames.join(", "), gameDetail(g)].filter(Boolean).join(" · ")}
              />
            ))}
          </ul>
        </section>
      ))}
    </Page>
  );
}
