"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { isTrackedPath } from "@/lib/analytics/paths";
import { trackPageview } from "./track";

/**
 * Step 20: the Umami tag, from the root layout, drawn only on public and family pages: no tag at
 * all on the senior's pages or a shared card. Umami's own page tracking is off (it would send
 * real addresses, ids and tokens included); trackPageview sends the cleaned page instead.
 * Do Not Track is honoured.
 */
export function Umami({ src, websiteId }: { src?: string; websiteId?: string }) {
  const pathname = usePathname();
  const on = Boolean(src && websiteId) && isTrackedPath(pathname);
  useEffect(() => {
    if (on) trackPageview(pathname);
  }, [on, pathname]);
  if (!on) return null;
  return (
    <script
      async
      src={src}
      data-website-id={websiteId}
      data-auto-track="false"
      data-do-not-track="true"
      data-exclude-search="true"
      data-exclude-hash="true"
    />
  );
}
