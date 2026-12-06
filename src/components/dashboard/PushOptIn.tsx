"use client";

import { BellRing } from "lucide-react";
import { useEffect, useState } from "react";
import { send } from "@/components/forms/api";
import { registerServiceWorker } from "@/components/pwa/offline-copies";
import { Btn } from "@/components/ui/Btn";

type State = "checking" | "unsupported" | "off" | "on" | "blocked" | "failed";

/** The browser wants the VAPID key as bytes. */
function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const base64 = (base64url + "=".repeat((4 - (base64url.length % 4)) % 4))
    .replace(/-/g, "+")
    .replace(/_/g, "/");
  const raw = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

const supported = () =>
  typeof window !== "undefined" &&
  "serviceWorker" in navigator &&
  "PushManager" in window &&
  "Notification" in window;

/**
 * Step 13: miss alerts by push need this device's permission. Asked for only when the person taps
 * the button, never on page load.
 */
export function PushOptIn({ publicKey }: { publicKey: string }) {
  const [state, setState] = useState<State>("checking");

  useEffect(() => {
    let live = true;
    void (async () => {
      if (!supported()) return live && setState("unsupported");
      if (Notification.permission === "denied") return live && setState("blocked");
      const registration = await navigator.serviceWorker.getRegistration("/");
      const subscription = await registration?.pushManager.getSubscription();
      if (live) setState(subscription ? "on" : "off");
    })();
    return () => {
      live = false;
    };
  }, []);

  async function turnOn() {
    setState("checking");
    try {
      const registration = await registerServiceWorker();
      if (!registration) return setState("failed");
      if ((await Notification.requestPermission()) !== "granted") return setState("blocked");
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: keyBytes(publicKey),
      });
      const saved = await send("/api/v1/push/subscriptions", "POST", subscription.toJSON());
      setState(saved.ok ? "on" : "failed");
    } catch {
      setState("failed");
    }
  }

  if (state === "checking" || state === "unsupported") return null;
  return (
    <div className="flex flex-col gap-2 rounded-card bg-card p-4 shadow-card">
      <p className="type-body-sm flex items-center gap-2 font-bold">
        <BellRing aria-hidden className="size-4 text-primary" />
        {state === "on"
          ? "Alerts are on for this phone."
          : "Get missed check-in alerts on this phone"}
      </p>
      {state === "blocked" && (
        <p className="type-caption text-ink-2">
          Alerts are blocked for this site in your browser’s settings. You’ll still get texts and
          email.
        </p>
      )}
      {state === "failed" && (
        <p role="alert" className="type-caption font-bold text-alert-text">
          That didn’t work. Please try again.
        </p>
      )}
      {(state === "off" || state === "failed") && (
        <Btn
          variant="secondary"
          label="Turn on alerts on this phone"
          onClick={() => void turnOn()}
        />
      )}
    </div>
  );
}
