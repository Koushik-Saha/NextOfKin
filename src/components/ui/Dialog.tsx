"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Btn } from "./Btn";
import { cx } from "./cx";
import { Field } from "./Field";
import type { VerbObject } from "./verb-object";

type DialogContent = {
  /** Plain-language consequence. It always comes first. */
  consequence: string;
  confirmLabel: VerbObject;
  onConfirm: () => void;
  onCancel: () => void;
  loading?: boolean;
} & (
  | { variant: "confirm-destructive" | "senior"; word?: never }
  | { variant: "typed-confirm"; word: string }
);

/** Exact match on purpose: case and spaces count. */
export function typedConfirmMatches(typed: string, word: string): boolean {
  return word.length > 0 && typed === word;
}

/** The sheet itself. Use Dialog on screens; this is separate so previews and tests can show it inline. */
export function DialogSheet({ labelId, ...props }: DialogContent & { labelId?: string }) {
  const { consequence, confirmLabel, onConfirm, onCancel, loading } = props;
  const [typed, setTyped] = useState("");
  const senior = props.variant === "senior";
  const locked = props.variant === "typed-confirm" && !typedConfirmMatches(typed, props.word);
  const surface = senior ? "senior" : "child";

  return (
    <div className="flex flex-col gap-4 rounded-card-lg bg-card p-5 text-ink shadow-raised">
      <p id={labelId} className={senior ? "type-senior-body" : "type-body"}>
        {consequence}
      </p>
      {props.variant === "typed-confirm" && (
        <Field
          label={`Type ${props.word} to confirm`}
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
        />
      )}
      <div className={cx("flex flex-col", senior ? "gap-4" : "gap-3")}>
        <Btn variant="secondary" label="Cancel" surface={surface} onClick={onCancel} />
        {senior ? (
          // A senior only ever sends a request, so this is not a destructive action.
          <Btn
            label={confirmLabel}
            surface="senior"
            loading={loading ?? false}
            onClick={onConfirm}
          />
        ) : (
          <Btn
            variant="danger"
            label={confirmLabel}
            disabled={locked}
            loading={loading}
            onClick={onConfirm}
          />
        )}
      </div>
    </div>
  );
}

export function Dialog({ open, ...content }: DialogContent & { open: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const labelId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={labelId}
      // Escape means Cancel. Browsers may close without a cancelable event, so onClose covers that.
      onCancel={(event) => {
        event.preventDefault();
        content.onCancel();
      }}
      onClose={() => {
        if (open) content.onCancel();
      }}
      className="m-auto w-full max-w-[390px] bg-transparent p-4 backdrop:bg-ink/40"
    >
      {/* Unmounted when closed, so a typed word never carries over to the next time. */}
      {open && <DialogSheet {...content} labelId={labelId} />}
    </dialog>
  );
}
