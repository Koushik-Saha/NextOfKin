import type { Metadata } from "next";
import type { ReactNode } from "react";
import { TimezoneReporter } from "@/components/senior/TimezoneReporter";
import { getSeniorSession } from "@/lib/auth/session";

export const metadata: Metadata = { title: "NextOfKin", robots: { index: false, follow: false } };

export default async function SeniorLayout({ children }: { children: ReactNode }) {
  const session = await getSeniorSession();
  return (
    <>
      {children}
      {session && <TimezoneReporter who={session.membershipId} />}
    </>
  );
}
