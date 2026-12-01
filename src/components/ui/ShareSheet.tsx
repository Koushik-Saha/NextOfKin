"use client";

import { Ban, Copy, Printer, QrCode } from "lucide-react";
import { cx, focusRing } from "./cx";

/** The time zone is required: the same instant is a different date in different places. */
export function formatLinkExpiry(expiresAt: Date, timeZone: string): string {
  const date = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone,
  }).format(expiresAt);
  return `Link expires ${date}`;
}

type ShareSheetProps = {
  expiresAt: Date;
  timeZone: string;
  onCopy: () => void;
  onShowQr: () => void;
  onPrint: () => void;
  onRevoke: () => void;
};

export function ShareSheet({
  expiresAt,
  timeZone,
  onCopy,
  onShowQr,
  onPrint,
  onRevoke,
}: ShareSheetProps) {
  const rows = [
    { label: "Copy link", Icon: Copy, onClick: onCopy },
    { label: "Show QR", Icon: QrCode, onClick: onShowQr },
    { label: "Print / PDF", Icon: Printer, onClick: onPrint },
    { label: "Revoke link", Icon: Ban, onClick: onRevoke, danger: true },
  ];
  return (
    <div className="rounded-card-lg bg-card px-4 py-2 shadow-raised">
      <p className="type-body-sm py-3 font-bold">{formatLinkExpiry(expiresAt, timeZone)}</p>
      <ul>
        {rows.map(({ label, Icon, onClick, danger }) => (
          <li key={label} className="border-t border-panel">
            <button
              type="button"
              onClick={onClick}
              className={cx(
                "type-body flex min-h-14 w-full items-center gap-3 text-left pressed:bg-panel",
                danger ? "text-danger" : "text-ink",
                focusRing,
              )}
            >
              <Icon aria-hidden className={cx("size-5 shrink-0", !danger && "text-primary")} />
              {label}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
