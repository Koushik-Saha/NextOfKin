"use client";

import { Paperclip } from "lucide-react";
import { useRef, useState } from "react";
import { FileProblem, uploadFile } from "@/components/forms/api";
import { SelectField } from "@/components/forms/SelectField";
import { UploadRow, type UploadState } from "@/components/forms/UploadRow";
import { Btn } from "@/components/ui/Btn";
import { cx, focusRing } from "@/components/ui/cx";
import { Field } from "@/components/ui/Field";
import {
  DOCUMENT_KINDS,
  DOCUMENT_TYPES,
  fileProblem,
  KIND_DEFAULT_LABELS,
  KIND_LABELS,
  type DocumentKind,
} from "@/lib/validation/documents";

const RETRY = "It didn’t upload. Your file is still here — tap Retry.";
const OFFLINE =
  "You’re offline, so it didn’t upload. Your file is still here — tap Retry once you’re connected.";

/**
 * "Add document" (Wires S11): what kind, a name (filled in from the kind until it is typed over),
 * and the file. A file that can't be kept says why before anything is sent. A failed upload stays
 * on screen with Retry.
 */
export function AddDocumentForm({
  parentId,
  offline,
  onAdded,
  onCancel,
}: {
  parentId: string;
  offline: boolean;
  onAdded: () => void;
  onCancel: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<DocumentKind | "">("");
  const [label, setLabel] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [upload, setUpload] = useState<UploadState>({ state: "picked" });
  const [errors, setErrors] = useState<{ kind?: string; label?: string; file?: string }>({});
  const busy = upload.state === "uploading";

  function chooseKind(next: string) {
    const nextKind = next as DocumentKind | "";
    // The name follows the kind until the person types their own.
    const prefilled = Object.values(KIND_DEFAULT_LABELS) as string[];
    if (label === "" || prefilled.includes(label))
      setLabel(nextKind ? KIND_DEFAULT_LABELS[nextKind] : "");
    setKind(nextKind);
    setErrors((e) => ({ ...e, kind: undefined }));
  }

  function choose(picked: File) {
    setUpload({ state: "picked" });
    // Every kind on this screen takes the same files, so the check needs no kind chosen yet.
    const problem = fileProblem(kind || "other", picked.type, picked.size);
    setErrors((e) => ({ ...e, file: problem ?? undefined }));
    setFile(problem ? null : picked);
  }

  async function add() {
    if (busy) return;
    const found: typeof errors = {};
    if (!kind) found.kind = "Please choose what kind of document this is.";
    if (!label.trim()) found.label = "Please give this document a name, like Insurance card.";
    if (!file) found.file = errors.file ?? "Please choose a file.";
    else found.file = fileProblem(kind || "other", file.type, file.size) ?? undefined;
    if (found.kind || found.label || found.file) return setErrors(found);
    if (!kind || !file) return;
    setErrors({});
    if (offline || !navigator.onLine)
      return setUpload({ state: "failed", message: OFFLINE, canRetry: true });

    setUpload({ state: "uploading", progress: 0 });
    try {
      await uploadFile(parentId, file, kind, label.trim(), (progress) =>
        setUpload({ state: "uploading", progress }),
      );
      setUpload({ state: "done" });
      onAdded();
    } catch (error) {
      if (error instanceof FileProblem) {
        setUpload({ state: "failed", message: error.message, canRetry: false });
      } else {
        setUpload({ state: "failed", message: navigator.onLine ? RETRY : OFFLINE, canRetry: true });
      }
    }
  }

  return (
    <div
      role="group"
      aria-label="Add a document"
      className="flex flex-col gap-3 rounded-card bg-card p-3 shadow-card"
    >
      <fieldset disabled={busy} className="flex flex-col gap-3">
        <div>
          <SelectField
            label="Kind"
            placeholder="Choose one"
            value={kind}
            onChange={chooseKind}
            options={DOCUMENT_KINDS.map((value) => ({ value, label: KIND_LABELS[value] }))}
          />
          {errors.kind && (
            <p role="alert" className="type-caption mt-2 font-bold text-alert-text">
              {errors.kind}
            </p>
          )}
        </div>
        <Field
          label="Name"
          maxLength={100}
          value={label}
          error={errors.label}
          onChange={(e) => setLabel(e.target.value)}
        />
        <div>
          <p className="type-caption mb-2 font-bold text-ink-2">File</p>
          <button
            type="button"
            onClick={() => input.current?.click()}
            className={cx(
              "type-body-sm inline-flex min-h-(--target-child) items-center gap-2 rounded-input border-[1.5px] border-primary bg-card px-4 font-bold text-primary-dark",
              focusRing,
            )}
          >
            <Paperclip aria-hidden className="size-4" />
            {file ? "Choose another file" : "Choose file"}
          </button>
          <p className="type-caption mt-2 text-muted">A photo or a PDF, up to 15 MB.</p>
          <input
            ref={input}
            type="file"
            aria-label="Document file"
            accept={DOCUMENT_TYPES.join(",")}
            className="sr-only"
            tabIndex={-1}
            onChange={(event) => {
              const picked = event.target.files?.[0];
              event.target.value = "";
              if (picked) choose(picked);
            }}
          />
          {errors.file && (
            <p role="alert" className="type-caption mt-2 font-bold text-alert-text">
              {errors.file}
            </p>
          )}
        </div>
      </fieldset>
      {file && <UploadRow name={file.name} upload={upload} onRetry={() => void add()} />}
      {offline && (
        <p className="type-caption font-bold text-ink-2">
          You’re offline, so uploading is paused until you’re connected.
        </p>
      )}
      <Btn
        label="Add document"
        loading={busy}
        disabled={offline || upload.state === "done"}
        onClick={() => void add()}
      />
      <Btn variant="secondary" label="Cancel" disabled={busy} onClick={onCancel} />
    </div>
  );
}
