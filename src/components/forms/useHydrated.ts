"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

/**
 * False in the server-drawn page, true once the page's code is running. Forms stay disabled until
 * then: text typed into a field before that is shown but never reaches the form, so Save would
 * wrongly say the field is empty.
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}
