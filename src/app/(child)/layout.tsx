import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { getCurrentUser, getSeniorSession, seniorHome } from "@/lib/auth/session";

/**
 * A second wall behind requireUser(): no child page can draw for a senior, even one that forgot its
 * guard. Being signed out is left to each page, which knows the address to come back to.
 */
export default async function ChildLayout({ children }: { children: ReactNode }) {
  const senior = (await getCurrentUser()) ? null : await getSeniorSession();
  if (senior) redirect(seniorHome(senior.door));
  return children;
}
