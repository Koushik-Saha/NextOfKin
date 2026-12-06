"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { SAVE_PROBLEMS } from "@/components/forms/api";
import { clearOfflineCopies } from "@/components/pwa/offline-copies";
import { Banner } from "@/components/ui/Banner";
import { Btn } from "@/components/ui/Btn";
import { signInHref } from "./links";

/** Accept for the signed-in account, then that parent's dashboard (S04 → S06). */
export function AcceptButton({ token }: { token: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function accept() {
    setBusy(true);
    setProblem(null);
    const response = await fetch(`/api/v1/invites/${encodeURIComponent(token)}/accept`, {
      method: "POST",
    }).catch(() => null);
    if (response?.ok) return router.push("/dashboard");
    setBusy(false);
    // The link changed state meanwhile (revoked, used): the page explains it.
    if (response && [404, 409, 410].includes(response.status)) return router.refresh();
    setProblem(navigator.onLine ? SAVE_PROBLEMS.failed : SAVE_PROBLEMS.offline);
  }

  return (
    <div className="flex flex-col gap-3">
      {problem && <Banner kind="warning">{problem}</Banner>}
      <Btn label="Accept invite" loading={busy} onClick={() => void accept()} />
    </div>
  );
}

/** Signs out of this account and comes back to the invite to sign in as the right one. */
export function SwitchAccount({ token }: { token: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <Btn
      variant="secondary"
      label="Use another account"
      loading={busy}
      onClick={() => {
        setBusy(true);
        void fetch("/api/v1/auth/logout", { method: "POST" })
          .then(clearOfflineCopies, clearOfflineCopies)
          .finally(() => window.location.assign(signInHref(token)));
      }}
    />
  );
}
