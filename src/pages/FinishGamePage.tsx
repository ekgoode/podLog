import { useConfirm } from "../components/confirm";
import { useEffect, useState, type FormEvent } from "react";
import { LIMITS, WIN_TYPES, gameToInput, type Game, type GameInput } from "../../shared/types";
import { applyGameInput, isRetryableStatus } from "../../shared/gameSaves";
import { knownGame, queueGameSave, rememberGame, unsavedFor } from "../gameSaves";
import { ApiRequestError, api, errorMessage } from "../api";
import { Choice, Field, Loading, Notice, Page, TextArea } from "../components/ui";
import { navigate } from "../router";
import { usePod } from "../session";

const DRAW = "draw";

/** Record (or change) how a game ended. */
export function FinishGamePage({ id }: { id: number }) {
  const ask = useConfirm();
  const pod = usePod();
  const [game, setGame] = useState<Game | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<string>("");
  const [winType, setWinType] = useState("");
  const [otherType, setOtherType] = useState(false);
  const [turns, setTurns] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<{ message: string; field?: string } | null>(null);
  const [saving, setSaving] = useState<"save" | "reopen" | null>(null);

  useEffect(() => {
    let cancelled = false;
    const fill = (server: Game) => {
      // Start from any change not saved yet (a knock-out made offline).
      const pending = unsavedFor(pod.id, id);
      const g = pending ? applyGameInput(server, pending.input) : server;
      setGame(g);
        const standing = g.seats.filter((s) => s.knockedOutTurn === null);
        const winner = g.seats.find((s) => s.won);
        setOutcome(g.result === "draw" ? DRAW : winner ? String(winner.playerId) : standing.length === 1 ? String(standing[0]!.playerId) : "");
        setWinType(g.winType ?? "");
        setOtherType(g.winType !== null && !(WIN_TYPES as readonly string[]).includes(g.winType));
        const lastKo = Math.max(0, ...g.seats.map((s) => s.knockedOutTurn ?? 0));
        setTurns(g.turns ? String(g.turns) : lastKo ? String(lastKo) : "");
      setNotes(g.notes ?? "");
    };
    api.game(pod.id, id).then(
      (g) => {
        if (cancelled) return;
        rememberGame(pod.id, g);
        fill(g);
      },
      (err: unknown) => {
        if (cancelled) return;
        // No connection: carry on from the copy the game screen last had.
        const offline = err instanceof ApiRequestError && isRetryableStatus(err.status) ? knownGame(pod.id, id) : undefined;
        if (offline) fill(offline);
        else setLoadError(errorMessage(err));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [pod.id, id]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!game) return;
    if (!outcome) {
      setError({ message: "Choose who won, or a draw", field: "winnerId" });
      return;
    }
    setSaving("save");
    setError(null);
    const draw = outcome === DRAW;
    await saveOrKeep({
      ...gameToInput(game),
      result: draw ? "draw" : "win",
      winnerId: draw ? null : Number(outcome),
      winType: draw ? null : winType || null,
      turns: turns ? Number(turns) : null,
      notes: notes || null,
    });
  }

  /**
   * Saves straight away when it can, so a problem with the input shows next to
   * its field. Without a connection (or with an earlier change still waiting),
   * the change is kept on this device and saved in the background.
   */
  async function saveOrKeep(input: GameInput) {
    if (unsavedFor(pod.id, id)) {
      queueGameSave(pod.id, id, input);
      navigate(pod.path(`/games/${id}`), { replace: true });
      return;
    }
    try {
      rememberGame(pod.id, await api.updateGame(pod.id, id, input));
      navigate(pod.path(`/games/${id}`), { replace: true });
    } catch (err) {
      if (err instanceof ApiRequestError && (isRetryableStatus(err.status) || err.status === 401)) {
        queueGameSave(pod.id, id, input);
        navigate(pod.path(`/games/${id}`), { replace: true });
        return;
      }
      setError({ message: errorMessage(err), field: err instanceof ApiRequestError ? err.field : undefined });
      setSaving(null);
    }
  }

  async function reopen() {
    if (!game) return;
    const ok = await ask({
      title: "Reopen this game?",
      body: <p>The result is cleared; knock-outs stay.</p>,
      action: "Reopen game",
      danger: false,
    });
    if (!ok) return;
    setSaving("reopen");
    setError(null);
    await saveOrKeep({ ...gameToInput(game), result: null, winnerId: null, winType: null });
  }

  const standing = game?.seats.filter((s) => s.knockedOutTurn === null) ?? [];
  const fieldError = (f: string) => (error?.field === f ? error.message : undefined);

  return (
    <Page
      title={game?.status === "finished" ? "Edit result" : "Finish game"}
      eyebrow={pod.name}
      back={{ to: pod.path(`/games/${id}`), label: "Game" }}
      action={
        game &&
        pod.permissions.editGames && (
          <button type="submit" form="finish-form" className="primary" disabled={saving !== null}>
            {saving === "save" ? "Saving…" : "Save result"}
          </button>
        )
      }
    >
      {loadError && <Notice>{loadError}</Notice>}
      {!game && !loadError && <Loading />}
      {game && !pod.permissions.editGames && <Notice kind="info">Only editors and the pod owner can record results.</Notice>}
      {game && pod.permissions.editGames && (
        <form id="finish-form" onSubmit={(e) => void submit(e)} noValidate>
          <Choice
            legend="Who won?"
            value={outcome}
            onChange={setOutcome}
            options={[
              ...standing.map((s) => ({ value: String(s.playerId), label: s.playerName, detail: s.deckName })),
              { value: DRAW, label: "Draw", detail: "Nobody won" },
            ]}
          />
          {standing.length < game.seats.length && (
            <p className="muted">Knocked-out players can't win. Undo their knock-out on the game screen if that's wrong.</p>
          )}
          {fieldError("winnerId") && <p className="field-error">{fieldError("winnerId")}</p>}

          {outcome && outcome !== DRAW && (
            <fieldset className="choice">
              <legend>How? (optional)</legend>
              <div className="chips">
                {WIN_TYPES.map((t) => (
                  <button
                    key={t}
                    type="button"
                    className="chip"
                    aria-pressed={!otherType && winType === t}
                    onClick={() => {
                      setOtherType(false);
                      setWinType(winType === t ? "" : t);
                    }}
                  >
                    {t}
                  </button>
                ))}
                <button
                  type="button"
                  className="chip"
                  aria-pressed={otherType}
                  onClick={() => {
                    setOtherType(!otherType);
                    setWinType("");
                  }}
                >
                  Other
                </button>
              </div>
            </fieldset>
          )}
          {outcome && outcome !== DRAW && otherType && (
            <Field
              label="Win type"
              value={winType}
              onChange={(e) => setWinType(e.target.value)}
              maxLength={LIMITS.winType}
              autoCapitalize="sentences"
              autoFocus
              error={fieldError("winType")}
            />
          )}

          <Field
            label="Turns (optional)"
            type="number"
            inputMode="numeric"
            min={1}
            max={999}
            value={turns}
            onChange={(e) => setTurns(e.target.value)}
            hint="How many turns the game lasted"
            error={fieldError("turns")}
          />
          <TextArea
            label="Notes (optional)"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            maxLength={LIMITS.notes}
            error={fieldError("notes")}
          />

          {error && !["winnerId", "winType", "turns", "notes"].includes(error.field ?? "") && <Notice>{error.message}</Notice>}

          {game.status === "finished" && (
            <section className="secondary-actions" aria-label="Reopen">
              <button type="button" className="secondary" disabled={saving !== null} onClick={() => void reopen()}>
                {saving === "reopen" ? "Reopening…" : "Reopen game"}
              </button>
            </section>
          )}
        </form>
      )}
    </Page>
  );
}
