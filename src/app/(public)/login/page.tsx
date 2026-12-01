import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { LoginForm } from "@/components/forms/LoginForm";
import { safeNextPath } from "@/lib/auth/next-path";
import { getCurrentUser, getSeniorSession, seniorHome } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Sign in · NextOfKin" };

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const { next, error } = await searchParams;
  const path = safeNextPath(next);
  if (await getCurrentUser()) redirect(path);
  // A senior is never shown a sign-in form.
  const senior = await getSeniorSession();
  if (senior) redirect(seniorHome(senior.door));
  return (
    <div className="mx-auto flex min-h-dvh max-w-[390px] flex-col">
      <header className="border-b border-border bg-card p-4 text-center">
        <h1 className="type-h3">Sign in</h1>
      </header>
      <main className="flex-1 p-4">
        <LoginForm next={path} expired={error === "expired"} />
      </main>
      <footer className="px-4 pb-4">
        <Link
          href="/privacy"
          className="type-micro inline-flex min-h-(--target-child) items-center text-muted"
        >
          Privacy promises · How NextOfKin handles your data
        </Link>
      </footer>
    </div>
  );
}
