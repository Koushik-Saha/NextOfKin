import { Check, Clock, Info, X } from "lucide-react";
import { cx } from "./cx";

/** Same values as checkins.status, plus neutral for anything that is not a check-in. */
export type ChipStatus = "ok" | "pending" | "missed" | "neutral";

// Neutral has no word in the docs, so its label is required. A chip is never an icon or color alone.
type StatusChipProps =
  { status: Exclude<ChipStatus, "neutral">; label?: string } | { status: "neutral"; label: string };

const chips = {
  ok: { Icon: Check, word: "Checked in", look: "bg-call-bg text-success-text" },
  pending: { Icon: Clock, word: "Pending", look: "bg-warning-bg text-warning-text" },
  missed: { Icon: X, word: "Missed", look: "bg-alert-bg text-alert-text" },
  neutral: { Icon: Info, word: "", look: "bg-panel text-ink-2" },
};

export function StatusChip({ status, label }: StatusChipProps) {
  const { Icon, word, look } = chips[status];
  return (
    <span
      className={cx(
        "type-caption inline-flex min-h-7 items-center gap-1 rounded-(--radius-full) px-3 font-bold",
        look,
      )}
    >
      <Icon aria-hidden className="size-4 shrink-0" />
      {label || word}
    </span>
  );
}
