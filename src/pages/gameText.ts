import { bracketLabel, type Game, type GameSummary } from "../../shared/types";

/** Today's date where you are, as YYYY-MM-DD. */
export function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** "Sat 20 Dec" (and the year if it isn't this year). */
export function formatDate(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number) as [number, number, number];
  const date = new Date(y, m - 1, d);
  return date.toLocaleDateString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: y === new Date().getFullYear() ? undefined : "numeric",
  });
}

export function resultTitle(g: Pick<GameSummary, "status" | "result" | "winnerName">): string {
  if (g.status === "in_progress") return "In progress";
  if (g.result === "draw") return "Draw";
  return `${g.winnerName ?? "Someone"} won`;
}

export function gameDetail(g: Pick<GameSummary, "winType" | "turns" | "bracket">): string {
  return [g.bracket ? bracketLabel(g.bracket) : null, g.winType, g.turns ? `${g.turns} turns` : null].filter(Boolean).join(" · ");
}

export function winnerName(game: Game): string | null {
  return game.seats.find((s) => s.won)?.playerName ?? null;
}
