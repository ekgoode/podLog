import { Link } from "../router";
import { discardGameSave, retryGameSaves, type UnsavedGame } from "../gameSaves";

/** Says whether a game's latest change has been saved, and what's happening if not. */
export function SaveStatus({ unsaved }: { unsaved: UnsavedGame }) {
  if (unsaved.state === "saving") {
    return (
      <p className="save-status" role="status">
        Saving…
      </p>
    );
  }
  if (unsaved.state === "failed") {
    return (
      <div className="notice notice-error" role="alert">
        <p>
          <strong>Couldn't save your last change.</strong> {unsaved.error}
        </p>
        <button type="button" className="secondary" onClick={() => discardGameSave(unsaved.podId, unsaved.gameId)}>
          Undo unsaved changes
        </button>
      </div>
    );
  }
  return (
    <div className="notice notice-warn" role="status">
      <p>
        <strong>Not saved yet.</strong>{" "}
        {unsaved.state === "signed-out"
          ? "Kept on this device until you sign in again."
          : "No connection. Kept on this device; saves when you're back online."}
      </p>
      {unsaved.state === "waiting" && (
        <button type="button" className="secondary" onClick={retryGameSaves}>
          Try now
        </button>
      )}
    </div>
  );
}

/**
 * A bar above the tab bar while any game change is waiting to be saved, so
 * you know even after leaving the game's screen. Taps open that game.
 */
export function UnsavedBar({ path, unsaved }: { path: string; unsaved: UnsavedGame[] }) {
  const stuck = unsaved.filter((u) => u.state !== "saving");
  const first = stuck[0];
  if (!first) return null;
  const to = `/pods/${first.podId}/games/${first.gameId}`;
  // The game's own screen already says so.
  if (stuck.length === 1 && path === to) return null;
  const what = stuck.length === 1 ? "A game change isn't saved yet" : `${stuck.length} game changes aren't saved yet`;
  return (
    <Link to={to} className="unsaved-bar" role="status">
      {first.state === "failed" ? "A game change couldn't be saved. Tap to see it." : `${what}. Tap to see it.`}
    </Link>
  );
}
