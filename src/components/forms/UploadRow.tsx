"use client";

import { CircleCheck, FileText, RotateCw, TriangleAlert } from "lucide-react";
import { cx, focusRing } from "@/components/ui/cx";

export type UploadState =
  | { state: "picked" }
  | { state: "uploading"; progress: number }
  | { state: "done" }
  | { state: "failed"; message: string; canRetry: boolean };

/**
 * One file on its way to storage (Wires S11): its name, how far it has got, and, when it fails, a
 * row that stays on screen with the reason and Retry. A failed upload never vanishes silently.
 */
export function UploadRow({
  name,
  upload,
  onRetry,
}: {
  name: string;
  upload: UploadState;
  onRetry: () => void;
}) {
  const percent =
    upload.state === "uploading" ? Math.round(Math.min(100, Math.max(0, upload.progress))) : 0;
  const failed = upload.state === "failed";
  return (
    <div
      className={cx(
        "flex min-h-16 items-center gap-3 rounded-card px-4 py-2",
        failed ? "border-2 border-alert bg-alert-bg" : "bg-panel",
      )}
    >
      {failed ? (
        <TriangleAlert aria-hidden className="size-5 shrink-0 text-alert" />
      ) : upload.state === "done" ? (
        <CircleCheck aria-hidden className="size-5 shrink-0 text-success-text" />
      ) : (
        <FileText aria-hidden className="size-5 shrink-0 text-primary" />
      )}
      <div className="min-w-0 flex-1">
        <p className="type-body-sm truncate font-bold">{name}</p>
        {upload.state === "uploading" && (
          <div
            role="progressbar"
            aria-label={`Uploading ${name}`}
            aria-valuenow={percent}
            aria-valuemin={0}
            aria-valuemax={100}
            className="mt-1 flex items-center gap-2"
          >
            <span className="h-2 flex-1 overflow-hidden rounded-(--radius-full) bg-card">
              <span className="block h-full bg-primary" style={{ width: `${percent}%` }} />
            </span>
            <span className="type-caption font-bold text-ink-2">{percent}%</span>
          </div>
        )}
        {upload.state === "picked" && <p className="type-caption text-muted">Ready to upload</p>}
        {upload.state === "done" && <p className="type-caption text-success-text">Uploaded</p>}
        {failed && (
          <p role="alert" className="type-caption font-bold text-alert-text">
            {upload.message}
          </p>
        )}
      </div>
      {failed && upload.canRetry && (
        <button
          type="button"
          onClick={onRetry}
          className={cx(
            "type-caption inline-flex min-h-(--target-child) shrink-0 items-center gap-1 rounded-(--radius-full) bg-card px-4 font-bold text-alert-text",
            focusRing,
          )}
        >
          <RotateCw aria-hidden className="size-4" />
          Retry
        </button>
      )}
    </div>
  );
}
