import { cardRowShell, cardShell } from "./CardSection";
import { cx } from "./cx";
import { listRowHeight, listRowShell, type ListRowSize } from "./ListRow.shell";

type SkeletonProps = { rows?: number } & (
  { shape: "card" } | { shape: "list"; size?: ListRowSize }
);

const bar = "block rounded-[3px] bg-panel";

/** Built from the real components' own shells, so content swaps in place without a layout jump. */
export function Skeleton({ rows = 3, ...props }: SkeletonProps) {
  const items = Array.from({ length: rows }, (_, index) => index);
  return (
    <div role="status">
      <span className="sr-only">Loading…</span>
      {props.shape === "card" ? (
        <div aria-hidden>
          <div className="mb-2 flex h-4 items-center">
            <span className={cx(bar, "h-3 w-24")} />
          </div>
          <div className={cardShell}>
            {items.map((item) => (
              <div key={item} className={cardRowShell}>
                <div className="type-body-sm flex h-[1lh] items-center justify-between">
                  <span className={cx(bar, "h-3 w-20")} />
                  <span className={cx(bar, "h-3 w-32")} />
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div aria-hidden className="flex flex-col gap-2">
          {items.map((item) => (
            <div key={item} className={cx(listRowShell, listRowHeight[props.size ?? "default"])}>
              <div className="flex-1">
                <div className="type-body flex h-[1lh] items-center">
                  <span className={cx(bar, "h-3 w-32")} />
                </div>
                <div className="type-caption flex h-[1lh] items-center">
                  <span className={cx(bar, "h-2 w-48")} />
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
