"use client";

import { useEffect, useRef, useState } from "react";

export type SaveOutcome = "ok" | "confirm" | "offline" | "failed";
export type SaveState =
  | { state: "idle" }
  | { state: "saving" }
  | { state: "saved" }
  | { state: "error"; message: string };

const SAVED_FOR_MS = 3000;

/**
 * One S13 control that saves itself (Step 11). The new value shows at once; if the save fails, the
 * value goes back to the last saved one and the control says so — never silently. "confirm" also
 * puts it back: the screen asks first, and saves again with the person's yes.
 */
export function useAutoSave<T>(
  saved: T,
  save: (value: T, confirmed: boolean) => Promise<SaveOutcome>,
  describe: (value: T) => string,
) {
  const [value, setValue] = useState(saved);
  const [status, setStatus] = useState<SaveState>({ state: "idle" });
  const last = useRef(saved);

  useEffect(() => {
    if (status.state !== "saved") return;
    const timer = setTimeout(() => setStatus({ state: "idle" }), SAVED_FOR_MS);
    return () => clearTimeout(timer);
  }, [status]);

  async function commit(next: T, confirmed = false): Promise<SaveOutcome> {
    setValue(next);
    setStatus({ state: "saving" });
    const outcome = await save(next, confirmed);
    if (outcome === "ok") {
      last.current = next;
      setStatus({ state: "saved" });
      return outcome;
    }
    setValue(last.current);
    setStatus(
      outcome === "confirm"
        ? { state: "idle" }
        : {
            state: "error",
            message:
              outcome === "offline"
                ? `You’re offline, so that didn’t save. It’s back to ${describe(last.current)}.`
                : `That didn’t save. It’s back to ${describe(last.current)}. Please try again.`,
          },
    );
    return outcome;
  }

  /** The last value the server accepted. */
  const lastSaved = () => last.current;
  return { value, status, commit, lastSaved };
}

/** The line under a control: Saving…, Saved ✓, or what went wrong. */
export function statusText(status: SaveState): string | null {
  if (status.state === "saving") return "Saving…";
  if (status.state === "saved") return "Saved ✓";
  if (status.state === "error") return status.message;
  return null;
}
