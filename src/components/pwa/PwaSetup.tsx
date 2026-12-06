"use client";

import { useEffect } from "react";
import "./install-prompt";
import { registerServiceWorker } from "./offline-copies";

/**
 * Starts the service worker once the page has loaded, so it never slows the first paint. Mounted
 * by the family and senior layouts only: public pages, and S05 above all, never start it.
 */
export function PwaSetup() {
  useEffect(() => {
    const start = () => void registerServiceWorker();
    if (document.readyState === "complete") start();
    else window.addEventListener("load", start, { once: true });
    return () => window.removeEventListener("load", start);
  }, []);
  return null;
}
