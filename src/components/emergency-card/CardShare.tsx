"use client";

import { Share2, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { send, SAVE_PROBLEMS } from "@/components/forms/api";
import { QrCode } from "@/components/forms/QrCode";
import { Banner } from "@/components/ui/Banner";
import { Btn } from "@/components/ui/Btn";
import { cx, focusRing } from "@/components/ui/cx";
import { Dialog } from "@/components/ui/Dialog";
import { formatLinkExpiry } from "@/components/ui/link-expiry";
import { ShareSheet } from "@/components/ui/ShareSheet";
import { useOnline } from "./OnlineState";

export type ActiveLink = {
  id: string;
  expiresAt: string;
  createdBy: string | null;
  lastViewedAt: string | null;
};
type Made = { id: string; url: string; expiresAt: string };

const shortDate = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone }).format(
    new Date(iso),
  );

/**
 * S08 Share (Step 15, Design ShareSheet): make a link that opens the card for 30 days (Q5), copy
 * it, show it as a QR code, print the card, and revoke links — this one or any still working. The
 * link itself is only ever on screen right after it is made: only its hash is kept.
 */
export function CardShare({
  parentId,
  first,
  timeZone,
  links,
}: {
  parentId: string;
  first: string;
  timeZone: string;
  links: ActiveLink[];
}) {
  const router = useRouter();
  const online = useOnline();
  const sheet = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [open, setOpen] = useState(false);
  const [made, setMade] = useState<Made | null>(null);
  const [madeState, setMadeState] = useState<"active" | "revoked">("active");
  const [showQr, setShowQr] = useState(false);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<{ id: string; label: string } | null>(null);

  useEffect(() => {
    const dialog = sheet.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  async function create() {
    setBusy(true);
    setProblem(null);
    const result = await send<Made>(`/api/v1/parents/${parentId}/share-links`, "POST", {});
    setBusy(false);
    if (!result.ok) return setProblem(SAVE_PROBLEMS[result.problem]);
    setMade(result.data);
    setMadeState("active");
    setShowQr(false);
    setCopied(false);
    router.refresh();
  }

  async function copy() {
    if (!made) return;
    await navigator.clipboard.writeText(made.url).then(
      () => setCopied(true),
      () => setCopied(false),
    );
  }

  async function revoke() {
    if (!revoking) return;
    setBusy(true);
    setProblem(null);
    const result = await send(`/api/v1/share-links/${revoking.id}`, "DELETE");
    setBusy(false);
    if (!result.ok) return setProblem(SAVE_PROBLEMS[result.problem]);
    if (made && revoking.id === made.id) setMadeState("revoked");
    setRevoking(null);
    router.refresh();
  }

  const others = links.filter((link) => link.id !== made?.id);
  return (
    <>
      {/* Offline (Step 19), sharing can't make or revoke a link. */}
      <Btn
        variant="secondary"
        icon={<Share2 />}
        label="Share"
        disabled={!online}
        onClick={() => setOpen(true)}
      />
      <dialog
        ref={sheet}
        aria-labelledby={titleId}
        onCancel={(event) => {
          event.preventDefault();
          setOpen(false);
        }}
        onClose={() => open && setOpen(false)}
        className="mx-auto mt-auto mb-0 w-full max-w-[390px] bg-transparent p-0 backdrop:bg-ink/40"
      >
        {open && (
          <div className="flex max-h-[85dvh] flex-col gap-4 overflow-y-auto rounded-t-card-lg bg-bg p-4">
            <div className="flex items-center gap-2">
              <h2 id={titleId} className="type-h3 flex-1">
                Share {first}’s card
              </h2>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className={cx(
                  "inline-flex min-h-(--target-child) items-center gap-1 px-2 font-bold text-primary-dark",
                  focusRing,
                )}
              >
                <X aria-hidden className="size-4" />
                Close
              </button>
            </div>
            {problem && <Banner kind="warning">{problem}</Banner>}

            {made && madeState === "active" ? (
              <>
                <ShareSheet
                  expiresAt={new Date(made.expiresAt)}
                  timeZone={timeZone}
                  onCopy={() => void copy()}
                  onShowQr={() => setShowQr((s) => !s)}
                  onPrint={() =>
                    window.open(`/api/v1/parents/${parentId}/export.pdf`, "_blank", "noopener")
                  }
                  onRevoke={() =>
                    setRevoking({
                      id: made.id,
                      label: formatLinkExpiry(new Date(made.expiresAt), timeZone),
                    })
                  }
                />
                <p className="type-caption break-all text-ink-2">{made.url}</p>
                {copied && (
                  <p role="status" className="type-body-sm font-bold text-success-text">
                    Link copied. Anyone with it can see the card until it expires or is revoked.
                  </p>
                )}
                {showQr && <QrCode text={made.url} label={`QR code for ${first}’s card`} />}
              </>
            ) : (
              <div className="flex flex-col gap-3 rounded-card bg-card p-4 shadow-card">
                {made && madeState === "revoked" && (
                  <p role="status" className="type-body-sm font-bold">
                    That link was revoked. It no longer opens the card.
                  </p>
                )}
                <p className="type-body-sm text-ink-2">
                  Anyone with the link can see {first}’s emergency card for 30 days, without an
                  account — for a hospital or a paramedic. You can revoke it any time.
                </p>
                <Btn label="Create a share link" loading={busy} onClick={() => void create()} />
              </div>
            )}

            {others.length > 0 && (
              <section aria-label="Links that still work" className="flex flex-col gap-2">
                <h3 className="type-label text-ink-2">Links that still work</h3>
                {others.map((link) => (
                  <div
                    key={link.id}
                    className="flex flex-col gap-1 rounded-card bg-card p-3 shadow-card"
                  >
                    <p className="type-body-sm font-bold">
                      {formatLinkExpiry(new Date(link.expiresAt), timeZone)}
                    </p>
                    <p className="type-caption text-ink-2">
                      {link.createdBy ? `Made by ${link.createdBy}` : "Made by the family"} ·{" "}
                      {link.lastViewedAt
                        ? `Last opened ${shortDate(link.lastViewedAt, timeZone)}`
                        : "Not opened yet"}
                    </p>
                    <Btn
                      variant="danger"
                      fullWidth={false}
                      label="Revoke link"
                      onClick={() =>
                        setRevoking({
                          id: link.id,
                          label: formatLinkExpiry(new Date(link.expiresAt), timeZone),
                        })
                      }
                    />
                  </div>
                ))}
              </section>
            )}
          </div>
        )}
      </dialog>
      <Dialog
        open={revoking !== null}
        variant="confirm-destructive"
        consequence={`Revoke this link (${revoking?.label.toLowerCase() ?? ""})? Anyone who has it will see that it no longer works. This can’t be undone.`}
        confirmLabel="Revoke link"
        loading={busy}
        onConfirm={() => void revoke()}
        onCancel={() => setRevoking(null)}
      />
    </>
  );
}
