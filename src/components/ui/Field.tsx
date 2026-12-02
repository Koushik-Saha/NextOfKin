"use client";

import { CircleHelp, TriangleAlert } from "lucide-react";
import { useId, type HTMLInputTypeAttribute, type InputHTMLAttributes } from "react";
import { cx } from "./cx";

type InputProps = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "id" | "type" | "size" | "className" | "aria-invalid" | "aria-describedby"
>;

type FieldProps = InputProps & {
  label: string;
  hint?: string;
  error?: string;
  /** A gentle question that does not stop saving, such as an unlikely date. Never shown with an error. */
  warning?: string | null;
  compact?: boolean;
  surface?: "child" | "senior";
  /** "password" is left out on purpose: there are no passwords in this system. */
  type?: Extract<HTMLInputTypeAttribute, "text" | "email" | "tel" | "date" | "time" | "number">;
};

export function Field({
  label,
  hint,
  error,
  warning,
  compact = false,
  surface = "child",
  type = "text",
  required,
  ...input
}: FieldProps) {
  const id = useId();
  const senior = surface === "senior";
  const showWarning = !error && warning;
  const describedBy =
    cx(error && `${id}-error`, showWarning && `${id}-warning`, hint && `${id}-hint`) || undefined;

  return (
    <div>
      <label
        htmlFor={id}
        className={cx(
          "mb-2 block text-ink-2",
          senior ? "type-senior-action" : "type-caption font-bold",
        )}
      >
        {label}
        {required && " *"}
      </label>
      <input
        {...input}
        id={id}
        type={type}
        required={required}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        // Padding gives back the extra border pixel, so nothing shifts between states.
        className={cx(
          "block w-full rounded-input bg-card text-ink placeholder:text-muted",
          senior ? "type-senior-body min-h-(--target-senior)" : "type-body",
          !senior && (compact ? "min-h-(--target-child)" : "min-h-[54px]"),
          error
            ? "border-2 border-alert px-[15px] focused:outline-2 focused:outline-offset-2 focused:outline-primary"
            : "border border-border-strong px-4 focused:border-2 focused:border-primary focused:px-[15px] focused:outline-none",
        )}
      />
      {error && (
        <p
          id={`${id}-error`}
          role="alert"
          className={cx(
            "mt-2 flex items-start gap-1 text-alert-text",
            senior ? "type-senior-action" : "type-caption font-bold",
          )}
        >
          <TriangleAlert
            aria-hidden
            className={cx("shrink-0", senior ? "size-7" : "size-[18px]")}
          />
          <span>{error}</span>
        </p>
      )}
      {showWarning && (
        <p
          id={`${id}-warning`}
          role="status"
          className="type-caption mt-2 flex items-start gap-1 font-bold text-warning-text"
        >
          <CircleHelp aria-hidden className="size-[18px] shrink-0 text-warning-solid" />
          <span>{warning}</span>
        </p>
      )}
      {hint && (
        <p
          id={`${id}-hint`}
          className={cx("mt-1 text-muted", senior ? "type-senior-support" : "type-micro")}
        >
          {hint}
        </p>
      )}
    </div>
  );
}
