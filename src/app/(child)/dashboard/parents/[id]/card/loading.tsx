import { Skeleton } from "@/components/ui/Skeleton";

/** Drawn from the card's own shells, so the real card replaces it without a jump. */
export default function Loading() {
  return (
    <div className="mx-auto max-w-[390px]">
      <div className="min-h-14 border-b border-border bg-card" />
      <div className="flex flex-col gap-6 px-4 pt-4 pb-28">
        <div className="h-44 rounded-card-lg bg-primary-bg" />
        <Skeleton shape="card" rows={2} />
        <Skeleton shape="card" rows={3} />
        <Skeleton shape="card" rows={3} />
      </div>
    </div>
  );
}
