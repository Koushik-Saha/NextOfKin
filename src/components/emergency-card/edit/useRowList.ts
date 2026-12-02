"use client";

import { useRef, useState } from "react";
import { send, type SaveResult } from "@/components/forms/api";
import type { Problem } from "./SectionForm";

export type Row<V> = { key: string; id?: string; values: V; saved?: V };
type Prepared<V> =
  { ok: true; values: V; body: unknown } | { ok: false; fields: Record<string, string> };

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const worst = (problems: Problem[]): Problem | null =>
  problems.includes("offline")
    ? "offline"
    : problems.includes("failed")
      ? "failed"
      : (problems[0] ?? null);

/**
 * A list section of the card, one row per request (POST new rows, PATCH changed ones, DELETE on
 * its own). Rows that saved are marked saved even when another row fails, and the failed row keeps
 * what was typed with its messages. With `ordered`, the order on screen is saved too.
 */
export function useRowList<V>({
  url,
  initial,
  blank,
  toBody,
  ordered = false,
  prepare,
  pendingExtra,
}: {
  url: string;
  initial: { id: string; values: V }[];
  blank: (rows: Row<V>[]) => V;
  toBody: (values: V) => unknown;
  ordered?: boolean;
  /** Runs before a row is sent, such as uploading its photos. May change the values. */
  prepare?: (row: Row<V>) => Promise<Prepared<V> | null>;
  /** Something outside `values` that still needs saving for this row, such as a picked photo. */
  pendingExtra?: (key: string) => boolean;
}) {
  const counter = useRef(0);
  const [rows, setRows] = useState<Row<V>[]>(() =>
    initial.map(({ id, values }) => ({ key: id, id, values, saved: values })),
  );
  const [savedOrder, setSavedOrder] = useState<string[]>(() => initial.map((row) => row.id));
  const [errors, setErrors] = useState<Record<string, Record<string, string>>>({});

  const rowDirty = (row: Row<V>) =>
    !row.id || !same(row.values, row.saved) || Boolean(pendingExtra?.(row.key));
  const orderChanged =
    ordered &&
    !same(
      rows.flatMap((row) => (row.id ? [row.id] : [])),
      savedOrder,
    );
  const dirty = rows.some(rowDirty) || orderChanged;

  const add = () =>
    setRows((current) => [
      ...current,
      { key: `new-${(counter.current += 1)}`, values: blank(current) },
    ]);
  const edit = (key: string, change: Partial<V>) =>
    setRows((current) =>
      current.map((row) =>
        row.key === key ? { ...row, values: { ...row.values, ...change } } : row,
      ),
    );
  const move = (key: string, by: -1 | 1) =>
    setRows((current) => {
      const from = current.findIndex((row) => row.key === key);
      const to = from + by;
      if (from < 0 || to < 0 || to >= current.length) return current;
      const next = [...current];
      const [row] = next.splice(from, 1);
      next.splice(to, 0, row);
      return next;
    });

  /** Saved rows are removed on the server first; a new row just goes. */
  async function remove(key: string): Promise<SaveResult<null>> {
    const row = rows.find((r) => r.key === key);
    if (row?.id) {
      const result = await send<null>(`${url}/${row.id}`, "DELETE");
      if (!result.ok) return result;
      setSavedOrder((order) => order.filter((id) => id !== row.id));
    }
    setRows((current) => current.filter((r) => r.key !== key));
    setErrors((current) => Object.fromEntries(Object.entries(current).filter(([k]) => k !== key)));
    return { ok: true, data: null };
  }

  async function save(): Promise<SaveResult<null>> {
    const problems: Problem[] = [];
    const nextErrors: Record<string, Record<string, string>> = {};
    // What each saved row sent, so anything typed while saving stays unsaved rather than lost.
    const done = new Map<string, { id: string; sent: V; values: V }>();
    const order = [...savedOrder];

    for (const row of rows) {
      if (!rowDirty(row)) continue;
      const prepared = prepare ? await prepare(row) : null;
      if (prepared && !prepared.ok) {
        nextErrors[row.key] = prepared.fields;
        problems.push("fields");
        continue;
      }
      const values = prepared?.values ?? row.values;
      const body = prepared?.body ?? toBody(values);
      if (row.id) {
        const result = await send(`${url}/${row.id}`, "PATCH", body);
        if (!result.ok) {
          if (result.fields) nextErrors[row.key] = result.fields;
          problems.push(result.problem);
          continue;
        }
        done.set(row.key, { id: row.id, sent: row.values, values });
      } else {
        const result = await send<{ id: string }>(url, "POST", body);
        if (!result.ok) {
          if (result.fields) nextErrors[row.key] = result.fields;
          problems.push(result.problem);
          continue;
        }
        order.push(result.data.id);
        done.set(row.key, { id: result.data.id, sent: row.values, values });
      }
    }

    // The order is saved only once every row has an id, so positions mean the same on both sides.
    if (ordered && problems.length === 0) {
      const wanted = rows.map((row) => row.id ?? done.get(row.key)!.id);
      for (const [index, id] of wanted.entries()) {
        if (order[index] === id) continue;
        const result = await send(`${url}/${id}`, "PATCH", { position: index + 1 });
        if (!result.ok) {
          problems.push(result.problem);
          break;
        }
        order.splice(order.indexOf(id), 1);
        order.splice(index, 0, id);
      }
    }

    setRows((current) =>
      current.map((row) => {
        const saved = done.get(row.key);
        if (!saved) return row;
        const untouched = same(row.values, saved.sent);
        return {
          ...row,
          id: saved.id,
          saved: saved.values,
          values: untouched ? saved.values : row.values,
        };
      }),
    );
    setSavedOrder(order);
    setErrors(nextErrors);
    const problem = worst(problems);
    return problem ? { ok: false, problem } : { ok: true, data: null };
  }

  return { rows, dirty, errors, add, edit, move, remove, save };
}
