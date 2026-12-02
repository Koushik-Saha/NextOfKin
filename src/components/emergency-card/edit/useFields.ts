"use client";

import { useState } from "react";
import { send, type SaveResult } from "@/components/forms/api";

/**
 * A section made of fields on the parent itself (profile, directives, pharmacy and hospital).
 * Saving sends only this section's keys to PATCH /parents/:id, so other sections are untouched.
 */
export function useFields<V extends Record<string, string>>(
  parentId: string,
  initial: V,
  toBody: (values: V) => Record<string, unknown> = (values) => values,
) {
  const [values, setValues] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const dirty = (Object.keys(values) as (keyof V)[]).some((key) => values[key] !== saved[key]);

  const set = (key: keyof V) => (value: string) =>
    setValues((current) => ({ ...current, [key]: value }));

  async function save(): Promise<SaveResult<unknown>> {
    const sent = values;
    const result = await send(`/api/v1/parents/${parentId}`, "PATCH", toBody(sent));
    setErrors(result.ok ? {} : (result.fields ?? {}));
    if (result.ok) setSaved(sent);
    return result;
  }

  return { values, set, dirty, errors, save, setErrors };
}
