"use client";

import { useEffect } from "react";

/**
 * Reports the device's time zone once a day, and again only if it changes. Entirely silent: if it
 * fails, it simply tries again the next time a page opens.
 */
export function TimezoneReporter({ who }: { who: string }) {
  useEffect(() => {
    const key = `nextofkin:timezone:${who}`;
    const report = async () => {
      try {
        const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
        if (!timezone) return;
        const today = `${new Date().toDateString()} ${timezone}`;
        if (localStorage.getItem(key) === today) return;
        const response = await fetch("/api/v1/senior/timezone", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ timezone }),
        });
        if (response.ok) localStorage.setItem(key, today);
      } catch {
        // Offline or private browsing. Nothing the senior needs to know about.
      }
    };
    void report();
  }, [who]);
  return null;
}
