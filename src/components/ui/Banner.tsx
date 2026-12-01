"use client";

import { Info, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { cx, focusRing } from "./cx";

export type BannerAction = {
  label: string;
  /** call = solid green, alert-solid = solid red, default = white with the banner's border. */
  kind?: "default" | "call" | "alert-solid";
  href?: string;
  onClick?: () => void;
};

type BannerProps = { children: ReactNode; actions?: BannerAction[] } & (
  | { kind: "info" | "warning"; onDismiss?: () => void }
  // An unresolved alert has no way to be dismissed.
  | { kind: "alert"; resolved?: false; onDismiss?: never }
  | { kind: "alert"; resolved: true; onDismiss?: () => void }
);

const looks = {
  info: {
    Icon: Info,
    box: "border-[1.5px] border-primary bg-primary-bg text-primary-dark",
    icon: "text-primary",
    pill: "inset-ring-primary text-primary-dark",
  },
  warning: {
    Icon: TriangleAlert,
    box: "border-2 border-warning-solid bg-warning-bg text-warning-text",
    icon: "text-warning-solid",
    pill: "inset-ring-warning-solid text-warning-text",
  },
  alert: {
    Icon: TriangleAlert,
    box: "border-2 border-alert bg-alert-bg font-bold text-alert-text",
    icon: "text-alert",
    pill: "inset-ring-alert text-alert-text",
  },
};

function PillAction({ action, border }: { action: BannerAction; border: string }) {
  const { label, kind = "default", href, onClick } = action;
  const className = cx(
    // Drawn 30px tall; the ::before area brings the touch target to 48px.
    "type-caption relative inline-flex min-h-[30px] min-w-(--target-child) items-center justify-center",
    "rounded-(--radius-full) px-4 font-bold before:absolute before:inset-x-0 before:-inset-y-[9px]",
    kind === "call" && "bg-call text-white pressed:bg-success-text",
    kind === "alert-solid" && "bg-alert text-white pressed:bg-alert-text",
    // A ring, not a border, so the ::before area keeps its full size.
    kind === "default" && cx("bg-card inset-ring-[1.5px] pressed:bg-panel", border),
    focusRing,
  );
  return href ? (
    <a href={href} onClick={onClick} className={className}>
      {label}
    </a>
  ) : (
    <button type="button" onClick={onClick} className={className}>
      {label}
    </button>
  );
}

export function Banner(props: BannerProps) {
  const { kind, children, actions = [] } = props;
  const { Icon, box, icon, pill } = looks[kind];
  const canDismiss = props.kind !== "alert" || props.resolved === true;
  const dismiss: BannerAction[] =
    canDismiss && props.onDismiss ? [{ label: "Dismiss", onClick: props.onDismiss }] : [];
  const pills = [...actions, ...dismiss];

  return (
    <div
      role={kind === "alert" ? "alert" : "status"}
      className={cx("type-banner flex items-start gap-3 rounded-card p-4", box)}
    >
      <Icon aria-hidden className={cx("size-[22px] shrink-0", icon)} />
      <div className="min-w-0 flex-1">
        <div>{children}</div>
        {pills.length > 0 && (
          // 18px between wrapped lines, so the 48px touch targets never overlap.
          <div className="mt-3 flex flex-wrap gap-x-2 gap-y-[18px]">
            {pills.map((action) => (
              <PillAction key={action.label} action={action} border={pill} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
