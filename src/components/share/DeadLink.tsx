/** S05's only other state. Unknown, revoked and expired links all look exactly like this (Spec §4). */
export function DeadLink() {
  return (
    <main className="mx-auto flex max-w-[480px] flex-col gap-4 px-4 py-10">
      <h1 className="type-h2">This link is no longer active — ask the family for a new one.</h1>
    </main>
  );
}
