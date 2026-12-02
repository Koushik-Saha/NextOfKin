import { Phone } from "lucide-react";
import { cx, focusRing } from "@/components/ui/cx";
import { displayPhone } from "@/components/wizard/shared";

/**
 * Every phone number on the card: a full-width tap-to-call row with a Call verb, in the call
 * green (design: green means call). 60px tall, above the 56px floor for call rows.
 */
export function CallRow({
  label,
  phone,
  number,
}: {
  /** The whole action, starting with the verb: "Call Dr. Patel — office". */
  label: `Call ${string}`;
  phone: string;
  /** The place in the calling order, for emergency contacts. */
  number?: number;
}) {
  return (
    <a
      href={`tel:${phone}`}
      className={cx(
        "flex min-h-(--target-call-row) w-full items-center gap-3 rounded-card bg-call-bg px-3 py-2 text-success-text pressed:bg-call pressed:text-white",
        focusRing,
      )}
    >
      <span
        aria-hidden
        className="type-h3 flex size-9 shrink-0 items-center justify-center rounded-(--radius-full) bg-call text-white"
      >
        {number ?? <Phone className="size-5" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="type-h3 block break-words">
          {number !== undefined && <span className="sr-only">{number}. </span>}
          {label}
        </span>
        <span className="type-body-sm block">{displayPhone(phone)}</span>
      </span>
    </a>
  );
}
