"use client";

import { useId } from "react";

export function TextArea({
  label,
  value,
  onChange,
  maxLength,
  error,
  hint,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  maxLength: number;
  error?: string;
  hint?: string;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="type-caption mb-2 block font-bold text-ink-2">
        {label}
      </label>
      <textarea
        id={id}
        rows={3}
        value={value}
        maxLength={maxLength}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
        onChange={(event) => onChange(event.target.value)}
        className={
          error
            ? "type-body block w-full rounded-input border-2 border-alert bg-card px-[15px] py-3 text-ink"
            : "type-body block w-full rounded-input border border-border-strong bg-card px-4 py-3 text-ink focused:border-2 focused:border-primary focused:px-[15px] focused:outline-none"
        }
      />
      {error && (
        <p id={`${id}-error`} role="alert" className="type-caption mt-2 font-bold text-alert-text">
          {error}
        </p>
      )}
      {hint && !error && (
        <p id={`${id}-hint`} className="type-micro mt-1 text-muted">
          {hint}
        </p>
      )}
    </div>
  );
}
