import type { Metadata } from "next";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { PwaSetup } from "@/components/pwa/PwaSetup";
import { getCurrentUser, getSeniorSession, seniorHome } from "@/lib/auth/session";

// Step 19: family pages are the installable app. Public pages, S05 above all, have no manifest.
export const metadata: Metadata = {
  manifest: "/manifest.webmanifest",
  icons: { apple: "/icons/apple-touch-icon.png" },
  appleWebApp: { capable: true, title: "NextOfKin", statusBarStyle: "default" },
};

/**
 * A second wall behind requireUser(): no child page can draw for a senior, even one that forgot its
 * guard. Being signed out is left to each page, which knows the address to come back to.
 */
export default async function ChildLayout({ children }: { children: ReactNode }) {
  const senior = (await getCurrentUser()) ? null : await getSeniorSession();
  if (senior) redirect(seniorHome(senior.door));
  return (
    <>
      {children}
      <PwaSetup />
    </>
  );
}
