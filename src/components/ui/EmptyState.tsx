"use client";

import { Btn } from "./Btn";

/** One sentence and the single button that fills the space. Nothing else belongs here. */
export function EmptyState(props: { sentence: string; actionLabel: string; onAction: () => void }) {
  return (
    <div className="flex flex-col gap-4 text-center">
      <p className="type-body text-ink-2">{props.sentence}</p>
      <Btn label={props.actionLabel} onClick={props.onAction} />
    </div>
  );
}
