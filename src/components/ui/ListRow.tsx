"use client";

import { ChevronRight } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { cx, focusRing } from "./cx";
import { listRowHeight, listRowShell, type ListRowSize } from "./ListRow.shell";

type ListRowProps = {
  title: string;
  sub?: string;
  icon?: ReactNode;
  /** Tint pill on the right, e.g. "Edit". Replaces the chevron. */
  tag?: string;
  size?: ListRowSize;
  /**
   * Inactive rows are dimmed and labeled, never hidden. The title is `muted` (6.2:1), not the design
   * doc's disabled gray (2.5:1): a medicine name must stay readable. Owner decision, 2026-12-01.
   */
  inactive?: boolean;
  href?: string;
  onClick?: () => void;
};

function Pill({ children, look }: { children: string; look: string }) {
  return (
    <span
      className={cx(
        "type-caption inline-flex min-h-7 shrink-0 items-center rounded-(--radius-full) px-3 font-bold",
        look,
      )}
    >
      {children}
    </span>
  );
}

export function ListRow({
  title,
  sub,
  icon,
  tag,
  size = "default",
  inactive,
  href,
  onClick,
}: ListRowProps) {
  const interactive = Boolean(href || onClick);
  const className = cx(listRowShell, listRowHeight[size], "text-left", interactive && focusRing);
  const content = (
    <>
      {icon && (
        <span
          aria-hidden
          className="flex size-[34px] shrink-0 items-center justify-center rounded-(--radius-full) bg-panel text-primary [&>svg]:size-5"
        >
          {icon}
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className={cx("type-body block font-bold", inactive && "text-muted")}>{title}</span>
        {sub && <span className="type-caption block text-muted">{sub}</span>}
      </span>
      {inactive && <Pill look="bg-panel text-ink-2">Inactive</Pill>}
      {tag && <Pill look="bg-primary-bg text-primary-dark">{tag}</Pill>}
      {interactive && !tag && !inactive && (
        <ChevronRight aria-hidden className="size-5 shrink-0 text-border-strong" />
      )}
    </>
  );

  if (href) {
    return (
      <Link href={href} onClick={onClick} className={className}>
        {content}
      </Link>
    );
  }
  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={className}>
        {content}
      </button>
    );
  }
  return <div className={className}>{content}</div>;
}
