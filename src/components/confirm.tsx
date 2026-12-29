import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";

/**
 * In-app confirmation for anything that can't be undone. The prompt names what
 * will happen, and the person has to tap the red button (which says exactly
 * what it does, e.g. "Delete game") to go ahead. Cancel is the default.
 */
export interface ConfirmOptions {
  title: string;
  body?: ReactNode;
  /** The red button's label: what it does, e.g. "Delete Sam and 2 decks". */
  action: string;
  /** Set false for actions that change things but don't delete them. */
  danger?: boolean;
}

type Ask = (options: ConfirmOptions) => Promise<boolean>;

const ConfirmContext = createContext<Ask | null>(null);

export function useConfirm(): Ask {
  const ask = useContext(ConfirmContext);
  if (!ask) throw new Error("useConfirm needs a ConfirmProvider");
  return ask;
}

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState<(ConfirmOptions & { resolve: (ok: boolean) => void }) | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);

  const ask = useCallback<Ask>(
    (options) =>
      new Promise<boolean>((resolve) => {
        setCurrent({ ...options, resolve });
      }),
    [],
  );

  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (current && !el.open) {
      el.showModal();
      // Start on Cancel, so a stray Enter or tap doesn't delete anything.
      cancelButton.current?.focus();
    }
    if (!current && el.open) el.close();
  }, [current]);

  function answer(ok: boolean) {
    current?.resolve(ok);
    setCurrent(null);
  }

  return (
    <ConfirmContext.Provider value={ask}>
      {children}
      <dialog
        ref={dialog}
        className="confirm"
        aria-labelledby="confirm-title"
        aria-describedby={current?.body ? "confirm-body" : undefined}
        // Escape, or the iPad's dismiss gesture.
        onCancel={(e) => {
          e.preventDefault();
          answer(false);
        }}
        // A tap outside the sheet cancels.
        onClick={(e) => e.target === e.currentTarget && answer(false)}
      >
        {current && (
          <div className="confirm-sheet">
            <h2 id="confirm-title">{current.title}</h2>
            {current.body && (
              <div id="confirm-body" className="confirm-body">
                {current.body}
              </div>
            )}
            <div className="confirm-actions">
              <button type="button" className={current.danger === false ? "primary" : "danger-solid"} onClick={() => answer(true)}>
                {current.action}
              </button>
              <button type="button" ref={cancelButton} className="secondary" onClick={() => answer(false)}>
                Cancel
              </button>
            </div>
          </div>
        )}
      </dialog>
    </ConfirmContext.Provider>
  );
}
