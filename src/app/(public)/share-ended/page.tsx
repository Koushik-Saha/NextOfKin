import type { Metadata } from "next";
import { DeadLink } from "@/components/share/DeadLink";

export const metadata: Metadata = {
  title: "NextOfKin",
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

/**
 * Where src/proxy.ts sends a share link that no longer opens the card, with a 404 status. A plain
 * page, drawn in full on the server, so it reads with no JavaScript, like the card itself.
 */
export default function ShareEnded() {
  return <DeadLink />;
}
