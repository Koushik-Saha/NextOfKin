"use client";

import { Phone } from "lucide-react";
import type { MouseEvent, ReactNode } from "react";
import { cx, focusRing } from "./cx";
import { checkVerbObject, type VerbObject } from "./verb-object";

export type BtnVariant = "primary" | "call" | "alert-solid" | "secondary" | "danger" | "disabled";

// Labels are a required prop, so a button can never be icon-only.
type BtnProps = {
  surface?: "child" | "senior";
  /** Hero actions are 60px tall. */
  hero?: boolean;
  /** Pass true or false (not undefined) on senior buttons that can load: it reserves the status line. */
  loading?: boolean;
  disabled?: boolean;
  fullWidth?: boolean;
  icon?: ReactNode;
  type?: "button" | "submit";
  /** Renders a link, for tap-to-call (tel:). */
  href?: string;
  onClick?: () => void;
} & (
  | { variant: "danger"; label: VerbObject }
  | { variant?: Exclude<BtnVariant, "danger">; label: string }
);

const look: Record<BtnVariant, string> = {
  primary: "bg-primary text-white shadow-raised",
  call: "bg-call text-white shadow-raised",
  "alert-solid": "bg-alert text-white",
  secondary: "border-[1.5px] border-primary bg-card text-primary-dark",
  danger: "border-[1.5px] border-danger bg-card text-danger",
  disabled: "cursor-not-allowed bg-panel text-disabled-text",
};

// "One step darker", using only tokens that exist.
const press: Record<BtnVariant, string> = {
  primary: "hover:bg-primary-dark pressed:bg-primary-dark",
  call: "pressed:bg-success-text",
  "alert-solid": "pressed:bg-alert-text",
  secondary: "pressed:bg-panel",
  danger: "pressed:bg-panel",
  disabled: "",
};

export function Btn({
  variant = "primary",
  label,
  surface = "child",
  hero = false,
  loading,
  disabled = false,
  fullWidth = true,
  icon,
  type = "button",
  href,
  onClick,
}: BtnProps) {
  if (variant === "danger") checkVerbObject(label);

  const senior = surface === "senior";
  const off = disabled || variant === "disabled";
  const blocked = off || loading === true;
  const shown: BtnVariant = off ? "disabled" : variant;
  const glyph = icon ?? (variant === "call" ? <Phone /> : null);

  const className = cx(
    "inline-flex items-center justify-center gap-2 rounded-button px-4 py-2 text-center",
    senior ? "type-senior-action" : "type-h3",
    hero ? "min-h-[60px]" : senior ? "min-h-(--target-senior)" : "min-h-[52px]",
    fullWidth && "w-full",
    look[shown],
    !blocked && press[shown],
    loading && "cursor-wait",
    focusRing,
  );
  const content = (
    <>
      {glyph && (
        <span aria-hidden className="shrink-0 [&>svg]:size-5">
          {glyph}
        </span>
      )}
      {/* A senior button never changes: its status goes below it instead. */}
      <span>{loading && !senior ? "Working…" : label}</span>
    </>
  );
  // aria-disabled (not disabled) while loading, so keyboard focus is not lost mid-action.
  const block = (event: MouseEvent) => event.preventDefault();

  const control = href ? (
    <a
      href={blocked ? undefined : href}
      role={blocked ? "link" : undefined}
      aria-disabled={blocked || undefined}
      className={className}
      onClick={blocked ? block : onClick}
    >
      {content}
    </a>
  ) : (
    <button
      type={type}
      disabled={off}
      aria-disabled={loading || undefined}
      aria-busy={loading || undefined}
      className={className}
      onClick={blocked ? block : onClick}
    >
      {content}
    </button>
  );

  if (!senior || loading === undefined) return control;
  return (
    <div className={fullWidth ? "w-full" : "inline-block"}>
      {control}
      <p role="status" className="type-senior-body mt-2 min-h-[2.125rem] text-ink-2">
        {loading ? "Working…" : ""}
      </p>
    </div>
  );
}
