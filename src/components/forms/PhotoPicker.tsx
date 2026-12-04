"use client";

import { useEffect, useMemo, useRef } from "react";
import { PhotoSlot } from "@/components/ui/PhotoSlot";
import { PHOTO_TYPES } from "@/lib/validation/documents";

export type PhotoState =
  | { state: "empty" }
  | { state: "picked"; file: File }
  | { state: "uploading"; file: File; progress: number }
  | { state: "uploaded"; src: string }
  | { state: "failed"; file: File };

/** PhotoSlot with a file picker behind it. The parent form decides when to upload. */
export function PhotoPicker({
  label,
  value,
  onPick,
  onRetry,
}: {
  label: string;
  value: PhotoState;
  onPick: (file: File) => void;
  onRetry: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const file = "file" in value ? value.file : null;
  // A local preview of the chosen file, released again when it is no longer shown.
  const preview = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);

  let slot;
  if (value.state === "uploading") slot = <PhotoSlot state="uploading" progress={value.progress} />;
  else if (value.state === "failed") slot = <PhotoSlot state="failed" onRetry={onRetry} />;
  else if (value.state === "uploaded")
    slot = <PhotoSlot state="uploaded" src={value.src} alt={label} />;
  else if (value.state === "picked" && preview)
    slot = <PhotoSlot state="uploaded" src={preview} alt={label} />;
  else slot = <PhotoSlot state="empty" onAdd={() => input.current?.click()} />;

  return (
    <div>
      <p className="type-caption mb-2 font-bold text-ink-2">{label}</p>
      <div className="flex items-center gap-3">
        {slot}
        {(value.state === "picked" || value.state === "uploaded") && (
          <button
            type="button"
            onClick={() => input.current?.click()}
            className="type-body-sm min-h-(--target-child) font-bold text-primary-dark underline"
          >
            Choose another photo
          </button>
        )}
      </div>
      <input
        ref={input}
        type="file"
        accept={PHOTO_TYPES.join(",")}
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(event) => {
          const picked = event.target.files?.[0];
          event.target.value = "";
          if (picked) onPick(picked);
        }}
      />
    </div>
  );
}
