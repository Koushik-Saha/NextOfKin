"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { Banner } from "@/components/ui/Banner";
import { clearInstallPrompt, useInstallPrompt } from "./install-prompt";

export const INSTALL_BANNER_KEY = "nok-install-banner";

function installed() {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

/** iPhone and iPad: no install event; the Share menu adds it. iPadOS reports itself as a Mac. */
function apple() {
  return (
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  );
}

/**
 * Step 19: "Put Margaret's card on your home screen", for family, on the dashboard, once setup is
 * done. Shown only where it can work (Chrome's install event, or an iPhone), never as a pop-up,
 * and gone for good on this device once dismissed or used.
 */
export function InstallBanner({ name }: { name: string }) {
  const prompt = useInstallPrompt();
  // Only the browser knows; the server draws nothing here.
  const browser = useSyncExternalStore(
    () => () => undefined,
    () => true,
    () => false,
  );
  const [done, setDone] = useState(false);

  useEffect(() => {
    const installedNow = () => {
      localStorage.setItem(INSTALL_BANNER_KEY, "installed");
      setDone(true);
    };
    window.addEventListener("appinstalled", installedNow);
    return () => window.removeEventListener("appinstalled", installedNow);
  }, []);

  if (!browser || done || localStorage.getItem(INSTALL_BANNER_KEY) || installed()) return null;
  const shown = prompt ? "ready" : apple() ? "apple" : null;
  if (!shown) return null;

  const finish = (how: string) => {
    localStorage.setItem(INSTALL_BANNER_KEY, how);
    setDone(true);
  };
  async function add() {
    if (!prompt) return;
    await prompt.prompt();
    const { outcome } = await prompt.userChoice;
    // Chrome offers its install event only once per page.
    clearInstallPrompt();
    if (outcome === "accepted") finish("installed");
  }

  return (
    <Banner
      kind="info"
      onDismiss={() => finish("dismissed")}
      actions={
        shown === "ready" ? [{ label: "Add to home screen", onClick: () => void add() }] : []
      }
    >
      <span className="font-bold">Put {name}’s card on your home screen</span>
      {shown === "apple"
        ? ". In Safari, tap Share, then “Add to Home Screen”. It opens in one tap, even offline."
        : ". It opens in one tap, even offline."}
    </Banner>
  );
}
