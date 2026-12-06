import type { Metadata } from "next";
import type { ReactNode } from "react";
import { PwaSetup } from "@/components/pwa/PwaSetup";
import { TimezoneReporter } from "@/components/senior/TimezoneReporter";
import { getSeniorSession } from "@/lib/auth/session";

// Step 19: the senior's home-screen icon opens S16, and stays within /senior/.
export const metadata: Metadata = {
  title: "NextOfKin",
  robots: { index: false, follow: false },
  manifest: "/senior.webmanifest",
  icons: { apple: "/icons/apple-touch-icon.png" },
  appleWebApp: { capable: true, title: "NextOfKin", statusBarStyle: "default" },
};

export default async function SeniorLayout({ children }: { children: ReactNode }) {
  const session = await getSeniorSession();
  return (
    <>
      {children}
      {session && <TimezoneReporter who={session.membershipId} />}
      <PwaSetup />
    </>
  );
}
