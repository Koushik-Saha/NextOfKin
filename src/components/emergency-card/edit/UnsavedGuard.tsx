"use client";

import { useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Btn } from "@/components/ui/Btn";

type Entry = { name: string; dirty: boolean; save: () => Promise<boolean> };
const GuardContext = createContext<((key: string, entry: Entry | null) => void) | null>(null);

/** A section tells the guard whether it has unsaved changes, and how to save them. */
export function useUnsaved(name: string, dirty: boolean, save: () => Promise<boolean>) {
  const report = useContext(GuardContext);
  const key = useId();
  const saveRef = useRef(save);
  useEffect(() => {
    saveRef.current = save;
  });
  useEffect(() => {
    report?.(key, { name, dirty, save: () => saveRef.current() });
  }, [report, key, name, dirty]);
  useEffect(() => () => report?.(key, null), [report, key]);
}

const joinNames = (names: string[]) =>
  names.length <= 1
    ? (names[0] ?? "")
    : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

/**
 * Leaving the edit screen with a section unsaved asks first: Save / Discard / Keep editing.
 * Links inside the app are caught before they navigate; closing or reloading the tab gets the
 * browser's own question.
 */
export function UnsavedGuard({ children }: { children: ReactNode }) {
  const router = useRouter();
  const entries = useRef(new Map<string, Entry>());
  const [leaving, setLeaving] = useState<{ href: string; names: string[] } | null>(null);
  const [saving, setSaving] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const labelId = useId();

  const report = useCallback((key: string, entry: Entry | null) => {
    if (entry) entries.current.set(key, entry);
    else entries.current.delete(key);
  }, []);
  const dirty = () => [...entries.current.values()].filter((entry) => entry.dirty);

  useEffect(() => {
    function onClick(event: MouseEvent) {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = (event.target as Element | null)?.closest?.("a[href]");
      if (!(link instanceof HTMLAnchorElement) || link.target || link.hasAttribute("download"))
        return;
      const url = new URL(link.href, location.href);
      if (url.origin !== location.origin || url.href === location.href) return;
      const unsaved = dirty();
      if (unsaved.length === 0) return;
      // Caught before Next's own link handler runs, so nothing navigates.
      event.preventDefault();
      event.stopPropagation();
      setLeaving({ href: url.pathname + url.search, names: unsaved.map((entry) => entry.name) });
    }
    function onBeforeUnload(event: BeforeUnloadEvent) {
      if (dirty().length > 0) event.preventDefault();
    }
    document.addEventListener("click", onClick, true);
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, []);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (leaving && !element.open) element.showModal();
    if (!leaving && element.open) element.close();
  }, [leaving]);

  async function saveAndLeave() {
    if (!leaving) return;
    setSaving(true);
    let ok = true;
    for (const entry of dirty()) ok = (await entry.save()) && ok;
    setSaving(false);
    const href = leaving.href;
    setLeaving(null);
    // A failed save stays on screen with its reason, next to the section.
    if (ok) router.push(href);
  }

  function discard() {
    if (!leaving) return;
    for (const [key, entry] of entries.current)
      entries.current.set(key, { ...entry, dirty: false });
    const href = leaving.href;
    setLeaving(null);
    router.push(href);
  }

  return (
    <GuardContext value={report}>
      {children}
      <dialog
        ref={dialog}
        aria-labelledby={labelId}
        onCancel={(event) => {
          event.preventDefault();
          setLeaving(null);
        }}
        className="m-auto w-full max-w-[390px] bg-transparent p-4 backdrop:bg-ink/40"
      >
        {leaving && (
          <div className="flex flex-col gap-4 rounded-card-lg bg-card p-5 text-ink shadow-raised">
            <p id={labelId} className="type-body">
              You have unsaved changes in {joinNames(leaving.names)}.
            </p>
            <div className="flex flex-col gap-3">
              <Btn label="Save" loading={saving} onClick={() => void saveAndLeave()} />
              <Btn variant="secondary" label="Discard" onClick={discard} />
              <Btn variant="secondary" label="Keep editing" onClick={() => setLeaving(null)} />
            </div>
          </div>
        )}
      </dialog>
    </GuardContext>
  );
}
