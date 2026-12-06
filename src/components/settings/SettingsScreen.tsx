"use client";

import { Clock, Download, LogOut, Mail, Printer, Shield, TriangleAlert, Users } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { useOnline } from "@/components/emergency-card/OnlineState";
import { clearOfflineCopies } from "@/components/pwa/offline-copies";
import { Banner } from "@/components/ui/Banner";
import { Btn } from "@/components/ui/Btn";
import { SectionLabel } from "@/components/ui/CardSection";
import { Dialog } from "@/components/ui/Dialog";
import { ListRow } from "@/components/ui/ListRow";

// S14 (Step 17): exports, share-link activity, the account, and the two deletes. The words of
// every delete say exactly what happens, when, and that it is permanent (Spec §4).

export type Activity = { id: string; when: string };
type Parent = { id: string; first: string; isAdmin: boolean; activity: Activity[] | null };

const OFFLINE =
  "You’re offline. Exporting and deleting need a connection, so they’re off until you’re back online.";

function Section({
  icon,
  label,
  children,
}: {
  icon: ReactNode;
  label: string;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-2">
      <SectionLabel icon={icon}>{label}</SectionLabel>
      {children}
    </section>
  );
}

type ExportState =
  | { step: "idle" }
  | { step: "working" }
  | { step: "done" }
  | { step: "emailed"; email: string }
  | { step: "failed" };

const fileNameOf = (response: Response, fallback: string) =>
  /filename="([^"]+)"/.exec(response.headers.get("content-disposition") ?? "")?.[1] ?? fallback;

/** One export row: makes the file on the server, says so while it works, then saves it. */
function ExportRow({
  title,
  sub,
  icon,
  url,
  fallbackName,
  online,
}: {
  title: string;
  sub: string;
  icon: ReactNode;
  url: string;
  fallbackName: string;
  online: boolean;
}) {
  const [state, setState] = useState<ExportState>({ step: "idle" });

  async function run() {
    if (state.step === "working") return;
    setState({ step: "working" });
    try {
      const response = await fetch(url);
      if (response.status === 202) {
        const { email } = (await response.json()) as { email: string };
        return setState({ step: "emailed", email });
      }
      if (!response.ok) return setState({ step: "failed" });
      const blob = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = blob;
      link.download = fileNameOf(response, fallbackName);
      link.click();
      setTimeout(() => URL.revokeObjectURL(blob), 60_000);
      setState({ step: "done" });
    } catch {
      setState({ step: "failed" });
    }
  }

  const status =
    state.step === "working"
      ? "Making the file… This can take a few seconds. We’ll email it if it takes a while."
      : state.step === "done"
        ? "Done — check your downloads."
        : state.step === "emailed"
          ? `There’s a lot to gather, so we’ll email a download link to ${state.email} in a few minutes. The link works for 24 hours.`
          : state.step === "failed"
            ? "We couldn’t make the file just now. Nothing was changed — please try again."
            : null;

  return (
    <div className="flex flex-col gap-1">
      <ListRow
        title={title}
        sub={online ? sub : "Needs a connection"}
        icon={icon}
        onClick={online ? () => void run() : undefined}
      />
      <p role="status" className="type-body-sm px-1 text-ink-2 empty:hidden">
        {status}
      </p>
    </div>
  );
}

type Confirming = "profile" | "account" | null;

export function SettingsScreen({ email, parent }: { email: string; parent?: Parent }) {
  const router = useRouter();
  const online = useOnline();
  const [confirming, setConfirming] = useState<Confirming>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function logOut() {
    setProblem(null);
    const done = await fetch("/api/v1/auth/logout", { method: "POST" }).then(
      (response) => response.ok,
      () => false,
    );
    if (done) {
      await clearOfflineCopies();
      router.replace("/login");
    } else setProblem("We couldn’t log you out just now. Check your connection and try again.");
  }

  async function remove(kind: "profile" | "account") {
    setBusy(true);
    setProblem(null);
    const url = kind === "profile" ? `/api/v1/parents/${parent!.id}` : "/api/v1/account";
    const response = await fetch(url, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirm: "DELETE" }),
    }).catch(() => null);
    setBusy(false);
    setConfirming(null);
    if (response?.ok) {
      await clearOfflineCopies();
      if (kind === "profile") router.replace("/dashboard");
      else router.replace("/");
      return;
    }
    if (response?.status === 409) {
      const { message } = (await response.json()) as { message: string };
      return setProblem(message);
    }
    setProblem(
      kind === "profile"
        ? "We couldn’t delete the profile just now. Nothing was changed — please try again."
        : "We couldn’t delete your account just now. Nothing was changed — please try again.",
    );
  }

  const name = parent?.first;
  return (
    <div className="flex flex-col gap-6">
      {!online && <Banner kind="warning">{OFFLINE}</Banner>}
      {problem && (
        <Banner kind="warning" onDismiss={() => setProblem(null)}>
          {problem}
        </Banner>
      )}

      {parent && (
        <Section icon={<Download />} label="Export">
          <ExportRow
            title="Export the card (PDF)"
            sub="Page 1: identity, allergies, meds"
            icon={<Printer />}
            url={`/api/v1/parents/${parent.id}/export.pdf`}
            fallbackName="emergency-card.pdf"
            online={online}
          />
          {parent.isAdmin && (
            <ExportRow
              title="Export everything (JSON)"
              sub="Card, meds, documents, check-ins"
              icon={<Download />}
              url={`/api/v1/parents/${parent.id}/export.json`}
              fallbackName="nextofkin-export.json"
              online={online}
            />
          )}
        </Section>
      )}

      {parent?.activity && (
        <Section icon={<Shield />} label="Share-link activity">
          {parent.activity.length === 0 ? (
            <p className="type-body-sm text-ink-2">
              No one has opened {name}’s card through a share link yet.
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {parent.activity.map((view) => (
                <li key={view.id}>
                  <ListRow
                    title="Card viewed via link"
                    sub={`${view.when} · public link`}
                    icon={<Clock />}
                  />
                </li>
              ))}
            </ul>
          )}
        </Section>
      )}

      <Section icon={<Users />} label="Your account">
        <ListRow title={email} sub="Signed in with an email link" icon={<Mail />} />
        <ListRow
          title="Log out"
          sub="Ends this session on this device"
          icon={<LogOut />}
          onClick={() => void logOut()}
        />
      </Section>

      <Section icon={<TriangleAlert />} label="Danger zone">
        <div className="flex flex-col gap-3">
          {parent?.isAdmin && (
            <Btn
              variant="danger"
              label={`Delete ${name}’s profile`}
              disabled={!online}
              onClick={() => setConfirming("profile")}
            />
          )}
          <Btn
            variant="danger"
            label="Delete my account"
            disabled={!online}
            onClick={() => setConfirming("account")}
          />
        </div>
        <p className="type-caption text-ink-2">
          Deleting a profile removes the card, meds, documents and check-ins, kills every share link
          at once, and is permanent after 30 days. You must type DELETE to confirm.
        </p>
      </Section>

      {parent?.isAdmin && (
        <Dialog
          open={confirming === "profile"}
          variant="typed-confirm"
          word="DELETE"
          consequence={`Delete ${name}’s profile? The card, medications, documents, check-ins and family circle disappear from NextOfKin now, for everyone, and every share link stops working at once. After 30 days it’s permanent: every record and file is erased for good, and only a note that a profile was deleted on this date is kept.`}
          confirmLabel={`Delete ${name}’s profile`}
          loading={busy}
          onConfirm={() => void remove("profile")}
          onCancel={() => setConfirming(null)}
        />
      )}
      <Dialog
        open={confirming === "account"}
        variant="typed-confirm"
        word="DELETE"
        consequence="Delete your account? You leave every family circle you’re in, you’re signed out everywhere, and your email, name and phone number are erased now. This can’t be undone. Profiles you helped with stay with their other Admins."
        confirmLabel="Delete my account"
        loading={busy}
        onConfirm={() => void remove("account")}
        onCancel={() => setConfirming(null)}
      />
    </div>
  );
}
