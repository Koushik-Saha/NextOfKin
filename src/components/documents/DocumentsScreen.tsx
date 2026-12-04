"use client";

import { FileText, IdCard, Link2, ScrollText, ShieldCheck, WifiOff, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { send, SAVE_PROBLEMS } from "@/components/forms/api";
import { useHydrated } from "@/components/forms/useHydrated";
import { useOnline } from "@/components/emergency-card/OnlineState";
import { Banner } from "@/components/ui/Banner";
import { Btn } from "@/components/ui/Btn";
import { SectionLabel } from "@/components/ui/CardSection";
import { cx, focusRing } from "@/components/ui/cx";
import { Dialog } from "@/components/ui/Dialog";
import { ListRow } from "@/components/ui/ListRow";
import { DOCUMENT_KINDS, KIND_LABELS, type DocumentKind } from "@/lib/validation/documents";
import { AddDocumentForm } from "./AddDocumentForm";

export type DocumentItem = {
  id: string;
  kind: DocumentKind;
  label: string;
  contentType: string;
  /** "Added Dec 4", drawn on the server so it reads the same before and after the page loads. */
  addedLabel: string;
  /** A 15-minute signed URL, for the small picture in the list. */
  url: string;
  linkedFromCard: boolean;
};

const ICONS: Record<DocumentKind, ReactNode> = {
  insurance: <ShieldCheck />,
  id: <IdCard />,
  advance_directive: <ScrollText />,
  other: <FileText />,
};
const isImage = (doc: DocumentItem) => doc.contentType.startsWith("image/");
type Problem = keyof typeof SAVE_PROBLEMS;

/**
 * S11. Grouped by kind, newest first. Tapping one opens it full screen. Admins add and delete;
 * Viewers only look. Offline, what is on screen stays viewable, and adding or deleting is paused
 * with the reason: nothing is queued.
 */
export function DocumentsScreen({
  parentId,
  isAdmin,
  documents,
}: {
  parentId: string;
  isAdmin: boolean;
  documents: DocumentItem[];
}) {
  const router = useRouter();
  const online = useOnline();
  const ready = useHydrated();
  const [adding, setAdding] = useState(false);
  const [viewing, setViewing] = useState<DocumentItem | null>(null);
  const [deleting, setDeleting] = useState<DocumentItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const canChange = isAdmin && online && ready;

  async function remove() {
    if (!deleting) return;
    setBusy(true);
    setProblem(null);
    const result = await send(`/api/v1/documents/${deleting.id}`, "DELETE");
    setBusy(false);
    if (!result.ok) return setProblem(result.problem);
    setDeleting(null);
    router.refresh();
  }

  const groups = DOCUMENT_KINDS.map((kind) => ({
    kind,
    docs: documents.filter((doc) => doc.kind === kind),
  })).filter((group) => group.docs.length > 0);

  return (
    <div className="flex flex-col gap-5">
      {isAdmin && !online && (
        <p role="status" className="type-caption flex items-start gap-2 font-bold text-ink-2">
          <WifiOff aria-hidden className="size-4 shrink-0" />
          You’re offline. You can open what’s on screen, but adding and deleting documents is paused
          until you’re connected.
        </p>
      )}
      {problem && <Banner kind="warning">{SAVE_PROBLEMS[problem]}</Banner>}

      {adding ? (
        <AddDocumentForm
          parentId={parentId}
          offline={!online}
          onCancel={() => setAdding(false)}
          onAdded={() => {
            setAdding(false);
            router.refresh();
          }}
        />
      ) : (
        isAdmin &&
        documents.length > 0 && (
          <Btn label="Add document" disabled={!canChange} onClick={() => setAdding(true)} />
        )
      )}

      {documents.length === 0 && !adding && (
        <div className="flex flex-col gap-4 rounded-card bg-card p-4 text-center shadow-card">
          <p className="type-body text-ink-2">
            No documents yet. Of everything you could add, the insurance card and the advance
            directive are the two that matter in an emergency.
          </p>
          {isAdmin && (
            <Btn label="Add document" disabled={!canChange} onClick={() => setAdding(true)} />
          )}
        </div>
      )}

      {groups.map(({ kind, docs }) => (
        <section key={kind} aria-label={KIND_LABELS[kind]} className="flex flex-col gap-1">
          <SectionLabel icon={ICONS[kind]}>{KIND_LABELS[kind]}</SectionLabel>
          <ul className="flex flex-col gap-3">
            {docs.map((doc) => (
              <li key={doc.id} className="flex flex-col gap-1">
                <ListRow
                  size="document"
                  title={doc.label}
                  sub={`${KIND_LABELS[doc.kind]} · ${doc.addedLabel}`}
                  icon={
                    isImage(doc) ? (
                      // A signed, short-lived URL: next/image would fetch and cache it again.
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={doc.url}
                        alt=""
                        className="size-full rounded-(--radius-full) object-cover"
                      />
                    ) : (
                      ICONS[doc.kind]
                    )
                  }
                  onClick={() => setViewing(doc)}
                />
                {doc.linkedFromCard && (
                  <p className="type-caption inline-flex items-center gap-1 self-start rounded-(--radius-full) bg-primary-bg px-3 py-1 font-bold text-primary-dark">
                    <Link2 aria-hidden className="size-4" />
                    Linked from the emergency card
                  </p>
                )}
                {isAdmin && (
                  <Btn
                    variant="danger"
                    fullWidth={false}
                    label={`Delete ${doc.label}`}
                    disabled={!canChange}
                    onClick={() => setDeleting(doc)}
                  />
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}

      <Viewer parentId={parentId} doc={viewing} onClose={() => setViewing(null)} />
      <Dialog
        open={deleting !== null}
        variant="confirm-destructive"
        consequence={`Delete ${deleting?.label ?? ""}? The file is removed for good and can’t be brought back.${
          deleting?.linkedFromCard ? " The emergency card will no longer link to it." : ""
        }`}
        confirmLabel={`Delete ${deleting?.label || "document"}`}
        loading={busy}
        onConfirm={() => void remove()}
        onCancel={() => setDeleting(null)}
      />
    </div>
  );
}

/**
 * Full screen, through the app's own address for the file, which answers with a fresh signed URL
 * each time: a document opened long after the list loaded still opens.
 */
function Viewer({
  parentId,
  doc,
  onClose,
}: {
  parentId: string;
  doc: DocumentItem | null;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (doc && !dialog.open) dialog.showModal();
    if (!doc && dialog.open) dialog.close();
  }, [doc]);
  const src = doc ? `/api/v1/parents/${parentId}/documents/${doc.id}` : "";

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClose={() => doc && onClose()}
      className="m-0 h-dvh max-h-none w-full max-w-none bg-ink p-0 text-white backdrop:bg-ink"
    >
      {doc && (
        <div className="flex h-full flex-col">
          <div className="flex min-h-14 items-center gap-2 px-4">
            <h2 id={titleId} className="type-h3 min-w-0 flex-1 truncate">
              {doc.label}
            </h2>
            <button
              type="button"
              onClick={onClose}
              className={cx(
                "type-body-sm inline-flex min-h-(--target-child) items-center gap-1 rounded-(--radius-full) bg-card px-4 font-bold text-ink",
                focusRing,
              )}
            >
              <X aria-hidden className="size-4" />
              Close
            </button>
          </div>
          <div className="flex min-h-0 flex-1 items-center justify-center p-2">
            {isImage(doc) ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={src} alt={doc.label} className="max-h-full max-w-full object-contain" />
            ) : (
              <iframe src={src} title={doc.label} className="h-full w-full rounded-card bg-card" />
            )}
          </div>
          <a
            href={src}
            target="_blank"
            rel="noreferrer"
            className={cx(
              "type-body-sm mx-4 mb-4 inline-flex min-h-(--target-child) items-center justify-center font-bold underline",
              focusRing,
            )}
          >
            Open in a new tab
          </a>
        </div>
      )}
    </dialog>
  );
}
