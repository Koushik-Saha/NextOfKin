"use client";

import { useSyncExternalStore } from "react";

/** Chrome's install event. Not in TypeScript's DOM types. */
export type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

let waiting: InstallPromptEvent | null = null;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());

// Listening from the moment this file loads, so the event is never missed. preventDefault stops
// Chrome's own install bar: nothing offers to install on load, or on a senior's page.
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    waiting = event as InstallPromptEvent;
    changed();
  });
  window.addEventListener("appinstalled", () => {
    waiting = null;
    changed();
  });
}

/** The install event Chrome offered, if it did. */
export function useInstallPrompt(): InstallPromptEvent | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => waiting,
    () => null,
  );
}

export function clearInstallPrompt() {
  waiting = null;
  changed();
}
