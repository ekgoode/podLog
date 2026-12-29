import { useConfirm } from "../components/confirm";
import { useEffect, useState } from "react";
import { gameToInput, type Game, type GameSeat } from "../../shared/types";
import { api, errorMessage } from "../api";
import { Loading, Notice, Page } from "../components/ui";
import { Link, navigate } from "../router";
import { usePod } from "../session";
import { useLoad } from "../useLoad";
import { applyGameInput } from "../../shared/gameSaves";
import { SaveStatus } from "../components/saveStatus";
import { discardGameSave, queueGameSave, rememberGame, useKnownGame, useUnsavedGame } from "../gameSaves";
import { formatDate, gameDetail, resultTitle, winnerName } from "./gameText";
import { ColorPips } from "../components/commander";
import { commanderLine } from "./deckText";

/** One game: who's still in, who knocked out whom, and the result. */
export function GamePage({ id }: { id: number }) {
  const ask = useConfirm();
  const pod = usePod();
  const [loaded, reload] = useLoad(() => api.game(pod.id, id), [pod.id, id]);
  const [knocking, setKnocking] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const unsaved = useUnsavedGame(pod.id, id);
  const latest = useKnownGame(pod.id, id);

  useEffect(() => {
    if (loaded.state === "ready") rememberGame(pod.id, loaded.data);
  }, [loaded, pod.id]);

  // The server's copy (the newest we have), with any change not saved yet on top.
  const server = latest ?? (loaded.state === "ready" ? loaded.data : null);
  const current = server && unsaved ? applyGameInput(server, unsaved.input) : server;
  const canEdit = pod.permissions.editGames;
  const live = current?.status === "in_progress";

  /** Changes the game. It shows at once and is saved in the background, retrying until it gets through. */
  function save(change: (input: ReturnType<typeof gameToInput>) => void) {
    if (!server) return;
    // Build on the unsaved change if there is one, so nothing is lost.
    const input = unsaved ? structuredClone(unsaved.input) : gameToInput(server);
    change(input);
    setError(null);
    setKnocking(null);
    queueGameSave(pod.id, id, input);
  }

  function setKnockout(playerId: number, turn: number | null, by: number | null) {
    save((input) => {
      input.seats = input.seats.map((s) =>
        s.playerId === playerId ? { ...s, knockedOutTurn: turn, knockedOutById: turn === null ? null : by } : s,
      );
    });
  }

  async function remove() {
    const ok = await ask({
      title: "Delete this game?",
      body: <p>Its result and knock-outs come out of everyone's stats. This can't be undone.</p>,
      action: "Delete game",
    });
    if (!ok) return;
    setBusy(true);
    try {
      await api.deleteGame(pod.id, id);
      discardGameSave(pod.id, id);
      navigate(pod.path("/games"), { replace: true });
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  const standing = current?.seats.filter((s) => s.knockedOutTurn === null) ?? [];
  const lastTurn = Math.max(0, ...(current?.seats.map((s) => s.knockedOutTurn ?? 0) ?? []));

  return (
    <Page
      title={current ? resultTitle({ ...current, winnerName: winnerName(current) }) : "Game"}
      eyebrow={current ? formatDate(current.playedOn) : pod.name}
      back={{ to: pod.path("/games"), label: "Games" }}
      action={
        current &&
        (unsaved || (canEdit && live)) && (
          // The save status sits with the main button, so it's in view while you tap.
          <div className="stack-tight">
            {unsaved && <SaveStatus unsaved={unsaved} />}
            {canEdit && live && (
              <button type="button" className="primary" onClick={() => navigate(pod.path(`/games/${id}/finish`))} disabled={busy}>
                {standing.length === 1 ? `Finish: ${standing[0]!.playerName} wins` : "Finish game"}
              </button>
            )}
          </div>
        )
      }
    >
      {loaded.state === "loading" && !current && <Loading />}
      {loaded.state === "error" && (
        <Notice onRetry={loaded.status === 404 ? undefined : reload}>
          {loaded.status === 404 ? "This game doesn't exist any more." : loaded.message}
        </Notice>
      )}
      {current && (
        <div className="stack">
          {!live && (gameDetail(current) || current.notes) && (
            <div className="card stack">
              {gameDetail(current) && <p className="result-line">{gameDetail(current)}</p>}
              {current.notes && <p style={{ whiteSpace: "pre-wrap" }}>{current.notes}</p>}
            </div>
          )}
          {live && <p className="muted">{canEdit ? "Tap “Knocked out” as players are eliminated." : "This game is still being played."}</p>}

          <ol className="seat-list" aria-label="Players">
            {current.seats.map((s) => (
              <SeatCard
                key={s.playerId}
                seat={s}
                game={current}
                canEdit={canEdit && live}
                busy={busy}
                open={knocking === s.playerId}
                defaultTurn={lastTurn || null}
                onOpen={() => setKnocking(knocking === s.playerId ? null : s.playerId)}
                onSave={(turn, by) => setKnockout(s.playerId, turn, by)}
              />
            ))}
          </ol>

          {error && <Notice>{error}</Notice>}

          {canEdit && (
            <section className="secondary-actions" aria-label="Manage game">
              {!live && (
                <Link to={pod.path(`/games/${id}/finish`)} className="button secondary">
                  Edit result
                </Link>
              )}
              {/* That screen saves the whole game, so it waits until changes here are saved. */}
              {!unsaved && (
                <Link to={pod.path(`/games/${id}/players`)} className="button secondary">
                  Edit players &amp; decks
                </Link>
              )}
              <button type="button" className="danger" disabled={busy} onClick={() => void remove()}>
                Delete game
              </button>
            </section>
          )}
        </div>
      )}
    </Page>
  );
}

function SeatCard({
  seat,
  game,
  canEdit,
  busy,
  open,
  defaultTurn,
  onOpen,
  onSave,
}: {
  seat: GameSeat;
  game: Game;
  canEdit: boolean;
  busy: boolean;
  open: boolean;
  defaultTurn: number | null;
  onOpen: () => void;
  onSave: (turn: number | null, by: number | null) => void;
}) {
  const [turn, setTurn] = useState(defaultTurn ? String(defaultTurn) : "");
  const [by, setBy] = useState("");
  // Each time the form opens, suggest the latest knock-out turn so far.
  useEffect(() => {
    if (open) {
      setTurn(defaultTurn ? String(defaultTurn) : "");
      setBy("");
    }
  }, [open, defaultTurn]);
  const out = seat.knockedOutTurn !== null;
  const killer = game.seats.find((s) => s.playerId === seat.knockedOutById)?.playerName;
  const borrowed = seat.deckBorrowed;

  return (
    <li className={`seat${out ? " seat-out" : ""}${seat.won ? " seat-winner" : ""}`}>
      <div className="seat-head">
        <span className="seat-no" aria-label={`Seat ${seat.seat}`}>
          {seat.seat}
        </span>
        <span className="seat-name">
          <span className="row-title">
            {seat.playerName}
            {seat.won && <span className="badge">Winner</span>}
          </span>
          <span className="row-detail">
            {seat.deckName}
            {borrowed ? ` (${seat.deckOwnerName}'s)` : ""} <ColorPips colors={seat.colorIdentity} /> · {commanderLine(seat)}
          </span>
          {out && (
            <span className="row-detail">
              Out on turn {seat.knockedOutTurn}
              {killer ? `, by ${killer}` : ""}
            </span>
          )}
        </span>
      </div>

      {canEdit && !open && (
        <button type="button" className="secondary" disabled={busy} onClick={out ? () => onSave(null, null) : onOpen}>
          {out ? "Undo knock-out" : "Knocked out"}
        </button>
      )}

      {canEdit && open && (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            const n = Number(turn);
            if (Number.isInteger(n) && n > 0) onSave(n, by ? Number(by) : null);
          }}
        >
          <div className="seat-actions">
            <div className="field">
              <label htmlFor={`turn-${seat.playerId}`}>On turn</label>
              <input
                id={`turn-${seat.playerId}`}
                type="number"
                inputMode="numeric"
                min={1}
                max={999}
                value={turn}
                onChange={(e) => setTurn(e.target.value)}
                required
                autoFocus
              />
            </div>
            <div className="field">
              <label htmlFor={`by-${seat.playerId}`}>By</label>
              <select id={`by-${seat.playerId}`} value={by} onChange={(e) => setBy(e.target.value)}>
                <option value="">No one</option>
                {game.seats
                  .filter((s) => s.playerId !== seat.playerId)
                  .map((s) => (
                    <option key={s.playerId} value={s.playerId}>
                      {s.playerName}
                    </option>
                  ))}
              </select>
            </div>
          </div>
          <div className="seat-actions">
            <button type="button" className="secondary" onClick={onOpen}>
              Cancel
            </button>
            <button type="submit" className="primary" disabled={busy || !(Number(turn) > 0)}>
              Save
            </button>
          </div>
        </form>
      )}
    </li>
  );
}
