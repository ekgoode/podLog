import { useCallback, useEffect, useState } from "react";
import { errorMessage } from "./api";

export type Loaded<T> =
  | { state: "loading" }
  | { state: "error"; message: string; status?: number }
  | { state: "ready"; data: T };

/** Runs `load` on mount and whenever `deps` change. */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[]): [Loaded<T>, () => void] {
  const [result, setResult] = useState<Loaded<T>>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setResult({ state: "loading" });
    load().then(
      (data) => !cancelled && setResult({ state: "ready", data }),
      (err: unknown) =>
        !cancelled &&
        setResult({
          state: "error",
          message: errorMessage(err),
          status: (err as { status?: number }).status,
        }),
    );
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, attempt]);

  return [result, useCallback(() => setAttempt((n) => n + 1), [])];
}
