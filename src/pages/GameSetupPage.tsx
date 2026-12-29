import { useEffect, useId, useState, type FormEvent } from "react";
import { MAX_SEATS, MIN_SEATS, gameToInput, type Deck, type Game, type GameInput, type Player } from "../../shared/types";
import { ApiRequestError, api, errorMessage } from "../api";
import { Field, Loading, Notice, Page } from "../components/ui";
import { Link, navigate } from "../router";
import { usePod } from "../session";
import { today } from "./gameText";

interface SeatDraft {
  playerId: number;
  deckId: number | null;
}

/**
 * Who's playing, in turn order, with which decks. New games start here (no id);
 * an existing game's players can be changed here too.
 */
export function GameSetupPage({ id }: { id?: number }) {
  const pod = usePod();
  const editing = id !== undefined;
  const [players, setPlayers] = useState<Player[] | null>(null);
  const [decks, setDecks] = useState<Deck[]>([]);
  const [game, setGame] = useState<Game | null>(null);
  const [playedOn, setPlayedOn] = useState(today());
  const [seats, setSeats] = useState<SeatDraft[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<{ message: string; field?: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const addId = useId();

  useEffect(() => {
    let cancelled = false;
    Promise.all([api.players(pod.id), api.decks(pod.id), editing ? api.game(pod.id, id) : Promise.resolve(null)]).then(
      ([ps, ds, g]) => {
        if (cancelled) return;
        setPlayers(ps);
        setDecks(ds);
        if (g) {
          setGame(g);
          setPlayedOn(g.playedOn);
          setSeats(g.seats.map((s) => ({ playerId: s.playerId, deckId: s.deckId })));
        }
      },
      (err: unknown) => !cancelled && setLoadError(errorMessage(err)),
    );
    return () => {
      cancelled = true;
    };
  }, [pod.id, editing, id]);

  const byId = new Map(players?.map((p) => [p.id, p]) ?? []);
  const unseated = players?.filter((p) => !seats.some((s) => s.playerId === p.id)) ?? [];

  function addPlayer(playerId: number) {
    const own = decks.filter((d) => d.ownerId === playerId);
    setSeats((list) => [...list, { playerId, deckId: own.length === 1 ? own[0]!.id : null }]);
  }

  function move(index: number) {
    setSeats((list) => {
      const next = [...list];
      [next[index - 1], next[index]] = [next[index]!, next[index - 1]!];
      return next;
    });
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (seats.some((s) => s.deckId === null)) {
      setError({ message: "Choose a deck for everyone", field: "seats" });
      return;
    }
    setSaving(true);
    setError(null);
    let input: GameInput = { playedOn, seats: seats.map((s) => ({ playerId: s.playerId, deckId: s.deckId! })) };
    if (game) {
      // Keep knock-outs and the result for players who are still in the game.
      const old = gameToInput(game);
      const ids = new Set(seats.map((s) => s.playerId));
      input = {
        ...old,
        playedOn,
        seats: input.seats.map((s) => {
          const was = old.seats.find((o) => o.playerId === s.playerId);
          const by = was?.knockedOutById ?? null;
          return {
            ...s,
            knockedOutTurn: was?.knockedOutTurn ?? null,
            knockedOutById: by !== null && ids.has(by) ? by : null,
          };
        }),
      };
      if (old.result === "win" && !ids.has(old.winnerId!)) {
        input = { ...input, result: null, winnerId: null, winType: null };
      }
    }
    try {
      const saved = game ? await api.updateGame(pod.id, game.id, input) : await api.createGame(pod.id, input);
      navigate(pod.path(`/games/${saved.id}`), { replace: true });
    } catch (err) {
      setError({ message: errorMessage(err), field: err instanceof ApiRequestError ? err.field : undefined });
      setSaving(false);
    }
  }

  const back = editing ? { to: pod.path(`/games/${id}`), label: "Game" } : { to: pod.path("/games"), label: "Games" };
  const winnerRemoved = game?.result === "win" && !seats.some((s) => s.playerId === game.seats.find((x) => x.won)?.playerId);

  if (!pod.permissions.editGames) {
    return (
      <Page title="Log a game" eyebrow={pod.name} back={back}>
        <Notice kind="info">Only editors and the pod owner can log games.</Notice>
      </Page>
    );
  }

  return (
    <Page
      title={editing ? "Players & decks" : "New game"}
      eyebrow={pod.name}
      back={back}
      action={
        players && (
          <button type="submit" form="game-setup" className="primary" disabled={saving || seats.length < MIN_SEATS}>
            {saving ? "Saving…" : editing ? "Save" : seats.length < MIN_SEATS ? `Add at least ${MIN_SEATS} players` : "Start game"}
          </button>
        )
      }
    >
      {loadError && <Notice>{loadError}</Notice>}
      {!players && !loadError && <Loading />}
      {players && players.length < MIN_SEATS && (
        <Notice kind="info">
          A game needs at least {MIN_SEATS} players on the roster. <Link to={pod.path("/players/new")}>Add a player</Link>
        </Notice>
      )}
      {players && players.length >= MIN_SEATS && (
        <form id="game-setup" onSubmit={(e) => void submit(e)} noValidate>
          <Field
            label="Date played"
            type="date"
            value={playedOn}
            max={today()}
            onChange={(e) => setPlayedOn(e.target.value)}
            required
            error={error?.field === "playedOn" ? error.message : undefined}
          />

          <section aria-labelledby="seats-heading">
            <h2 id="seats-heading">Players in turn order</h2>
            {seats.length > 0 && (
              <ol className="seat-list">
                {seats.map((seat, i) => {
                  const player = byId.get(seat.playerId);
                  const own = decks.filter((d) => d.ownerId === seat.playerId);
                  const others = decks.filter((d) => d.ownerId !== seat.playerId);
                  return (
                    <li key={seat.playerId} className="seat">
                      <div className="seat-head">
                        <span className="seat-no" aria-label={`Seat ${i + 1}`}>
                          {i + 1}
                        </span>
                        <span className="seat-name row-title">{player?.name ?? "Player"}</span>
                        <span className="seat-tools">
                          <button
                            type="button"
                            className="icon-button"
                            aria-label={`Move ${player?.name} earlier`}
                            disabled={i === 0}
                            onClick={() => move(i)}
                          >
                            ↑
                          </button>
                          <button
                            type="button"
                            className="icon-button"
                            aria-label={`Remove ${player?.name}`}
                            onClick={() => setSeats((list) => list.filter((_, j) => j !== i))}
                          >
                            ✕
                          </button>
                        </span>
                      </div>
                      <div className="field">
                        <label htmlFor={`${addId}-deck-${seat.playerId}`} className="visually-hidden">
                          {player?.name}'s deck
                        </label>
                        <select
                          id={`${addId}-deck-${seat.playerId}`}
                          value={seat.deckId ?? ""}
                          onChange={(e) =>
                            setSeats((list) => list.map((s, j) => (j === i ? { ...s, deckId: Number(e.target.value) } : s)))
                          }
                          aria-invalid={seat.deckId === null && error?.field === "seats" ? true : undefined}
                        >
                          <option value="" disabled>
                            Choose a deck
                          </option>
                          {own.length > 0 && (
                            <optgroup label={`${player?.name}'s decks`}>
                              {own.map((d) => (
                                <option key={d.id} value={d.id}>
                                  {d.name} ({d.commander})
                                </option>
                              ))}
                            </optgroup>
                          )}
                          {others.length > 0 && (
                            <optgroup label="Borrowed">
                              {others.map((d) => (
                                <option key={d.id} value={d.id}>
                                  {d.name}, {d.ownerName}'s
                                </option>
                              ))}
                            </optgroup>
                          )}
                        </select>
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
            {decks.length === 0 && (
              <Notice kind="info">
                Nobody has a deck yet. <Link to={pod.path("/decks/new")}>Add a deck</Link>
              </Notice>
            )}
          </section>

          {seats.length < MAX_SEATS && unseated.length > 0 && (
            <div className="field">
              <label htmlFor={addId}>{seats.length === 0 ? "Who's playing?" : "Add another player"}</label>
              <select
                id={addId}
                value=""
                onChange={(e) => {
                  if (e.target.value) addPlayer(Number(e.target.value));
                }}
              >
                <option value="">Choose a player…</option>
                {unseated.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {winnerRemoved && <Notice kind="info">The winner is no longer in this game, so saving reopens it.</Notice>}
          {error && error.field !== "playedOn" && <Notice>{error.message}</Notice>}
        </form>
      )}
    </Page>
  );
}
