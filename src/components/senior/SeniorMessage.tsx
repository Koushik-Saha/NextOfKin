import type { ReactNode } from "react";

/** One thing to read, and at most one thing to do. */
export function SeniorMessage({
  title,
  body,
  children,
}: {
  title: string;
  body: string;
  children?: ReactNode;
}) {
  return (
    <main className="mx-auto flex max-w-[390px] flex-col gap-6 px-7 py-10">
      <h1 className="type-senior-greeting break-words">{title}</h1>
      <p className="type-senior-body text-ink-2">{body}</p>
      {children}
    </main>
  );
}
