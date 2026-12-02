"use client";

import { useId } from "react";

/** A native dropdown, drawn like a Field: phones show their own picker, which people already know. */
export function SelectField({
  label,
  value,
  onChange,
  options,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: readonly { value: string; label: string }[];
  placeholder: string;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="type-caption mb-2 block font-bold text-ink-2">
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="type-body block min-h-[54px] w-full rounded-input border border-border-strong bg-card px-4 text-ink focused:border-2 focused:border-primary focused:px-[15px] focused:outline-none"
      >
        <option value="">{placeholder}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}
