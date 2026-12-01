"use client";

import { Camera, RotateCw } from "lucide-react";
import { cx, focusRing } from "./cx";

type PhotoSlotProps =
  | { state: "empty"; onAdd: () => void }
  | { state: "uploading"; progress: number }
  | { state: "uploaded"; src: string; alt: string }
  | { state: "failed"; onRetry: () => void };

const slot = "flex size-[84px] flex-col items-center justify-center gap-1 rounded-card";
const dashed = "border border-dashed border-border-strong bg-panel";

export function PhotoSlot(props: PhotoSlotProps) {
  switch (props.state) {
    case "empty":
      return (
        <button
          type="button"
          onClick={props.onAdd}
          className={cx(slot, dashed, "type-caption font-bold text-primary-dark", focusRing)}
        >
          <Camera aria-hidden className="size-6" />
          Add
        </button>
      );
    case "uploading": {
      const percent = Math.round(Math.min(100, Math.max(0, props.progress)));
      return (
        <div
          role="progressbar"
          aria-label="Uploading photo"
          aria-valuenow={percent}
          aria-valuemin={0}
          aria-valuemax={100}
          className={cx(slot, dashed, "type-caption font-bold text-ink-2")}
        >
          {percent}%
        </div>
      );
    }
    case "uploaded":
      return (
        // Photos are short-lived signed URLs, which next/image would re-fetch and cache.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={props.src} alt={props.alt} className="size-[84px] rounded-card object-cover" />
      );
    case "failed":
      return (
        <button
          type="button"
          onClick={props.onRetry}
          className={cx(slot, "type-caption bg-alert-bg font-bold text-alert-text", focusRing)}
        >
          <RotateCw aria-hidden className="size-6" />
          Retry
        </button>
      );
  }
}
