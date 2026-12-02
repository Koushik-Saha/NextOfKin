"use client";

import { useId } from "react";
import { cx } from "@/components/ui/cx";

export type SegmentOption<T extends string> = { value: T; label: string; description?: string };

/**
 * A choice of a few options, shown side by side (design doc: `panel` track). Real radio buttons, so
 * the keyboard and screen readers work as people expect. Nothing is chosen until someone chooses.
 */
export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
  error,
  name,
}: {
  label: string;
  options: readonly SegmentOption<T>[];
  value: T | null;
  onChange: (value: T) => void;
  error?: string;
  name?: string;
}) {
  const id = useId();
  const chosen = options.find((option) => option.value === value);
  return (
    <fieldset aria-describedby={chosen?.description ? `${id}-about` : undefined}>
      <legend className="type-caption mb-2 font-bold text-ink-2">{label}</legend>
      <div
        className={cx("flex gap-1 rounded-button bg-panel p-1", error && "outline-2 outline-alert")}
      >
        {options.map((option) => (
          <label
            key={option.value}
            className={cx(
              "type-body-sm flex min-h-(--target-child) flex-1 cursor-pointer items-center justify-center rounded-input px-2 text-center",
              "has-focus-visible:outline-2 has-focus-visible:outline-primary-dark",
              option.value === value
                ? "bg-card font-bold text-primary-dark shadow-card"
                : "text-ink-2",
            )}
          >
            <input
              type="radio"
              className="sr-only"
              name={name ?? id}
              value={option.value}
              checked={option.value === value}
              onChange={() => onChange(option.value)}
            />
            {option.label}
          </label>
        ))}
      </div>
      {chosen?.description && (
        <p id={`${id}-about`} className="type-caption mt-2 text-ink-2">
          {chosen.description}
        </p>
      )}
      {error && <p className="type-caption mt-2 font-bold text-alert-text">{error}</p>}
    </fieldset>
  );
}
