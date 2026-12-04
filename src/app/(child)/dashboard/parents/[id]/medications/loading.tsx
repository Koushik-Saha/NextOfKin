import { Skeleton } from "@/components/ui/Skeleton";

/** The list's own shape, so the real list replaces it without a jump. */
export default function Loading() {
  return (
    <div className="mx-auto max-w-[390px]">
      <div className="min-h-14 border-b border-border bg-card" />
      <div className="flex flex-col gap-4 px-4 pt-4 pb-10">
        <Skeleton shape="card" rows={3} />
      </div>
    </div>
  );
}
