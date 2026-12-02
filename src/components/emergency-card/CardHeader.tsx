import Link from "next/link";
import { focusRing } from "@/components/ui/cx";

/** The bar at the top of the card screens: where Back goes, and the screen's name. */
export function CardHeader({
  back,
  backLabel,
  title,
}: {
  back: string;
  backLabel: string;
  title: string;
}) {
  return (
    <header className="flex min-h-14 items-center gap-2 border-b border-border bg-card px-4">
      <Link
        href={back}
        className={`type-body-sm min-h-(--target-child) content-center font-bold text-primary-dark ${focusRing}`}
      >
        ‹ {backLabel}
      </Link>
      <h1 className="type-h3 flex-1 text-center">{title}</h1>
      <span className="w-20" />
    </header>
  );
}
