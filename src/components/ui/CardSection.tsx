import { TriangleAlert } from "lucide-react";
import { useId, type ReactNode } from "react";
import { cx } from "./cx";

export type CardRow = { label: string; value?: ReactNode };
export type Allergy = { name: string; severity?: string; reaction?: string };

/** Absence is information: a missing value is stated, never left blank or hidden. */
const NOT_RECORDED = "Not recorded";

export const cardShell = "rounded-card bg-card px-4 shadow-card";
export const cardRowShell = "border-b border-panel py-3 last:border-b-0";

export function SectionLabel({
  id,
  icon,
  children,
}: {
  id?: string;
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <h2 id={id} className="type-label mb-2 flex items-center gap-2 text-ink-2">
      <span aria-hidden className="shrink-0 [&>svg]:size-4">
        {icon}
      </span>
      {children}
    </h2>
  );
}

type CardSectionProps = {
  label: string;
  icon: ReactNode;
  rows?: CardRow[];
  /** identity is the tinted banner at the top of the card. Its label is for screen readers only. */
  variant?: "default" | "identity";
  children?: ReactNode;
};

export function CardSection({
  label,
  icon,
  rows = [],
  variant = "default",
  children,
}: CardSectionProps) {
  const id = useId();
  const identity = variant === "identity";
  return (
    <section aria-labelledby={id}>
      {identity ? (
        <h2 id={id} className="sr-only">
          {label}
        </h2>
      ) : (
        <SectionLabel id={id} icon={icon}>
          {label}
        </SectionLabel>
      )}
      <div className={identity ? "rounded-card-lg bg-primary-bg p-4" : cardShell}>
        {children}
        {rows.length > 0 && (
          <dl>
            {rows.map((row) => (
              <div
                key={row.label}
                className={cx("flex items-start justify-between gap-4", cardRowShell)}
              >
                <dt className="type-banner text-muted">{row.label}</dt>
                <dd className="type-body-sm text-right">{row.value || NOT_RECORDED}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </section>
  );
}

/**
 * The loudest thing on any screen. alert-bg + 2px alert border + the solid "TELL STAFF FIRST" tag
 * is reserved for this component: do not reuse that combination anywhere else.
 */
export function AllergiesSection({ allergies }: { allergies: Allergy[] }) {
  const id = useId();
  return (
    <section aria-labelledby={id}>
      <SectionLabel id={id} icon={<TriangleAlert />}>
        Allergies
      </SectionLabel>
      <div className="rounded-card border-2 border-alert bg-alert-bg p-4 text-alert-text">
        <p className="type-label inline-block rounded-(--radius-full) bg-alert px-3 py-1 text-white">
          TELL STAFF FIRST
        </p>
        {allergies.length === 0 ? (
          <p className="type-body-lg mt-2 font-bold">{NOT_RECORDED}</p>
        ) : (
          <ul>
            {allergies.map(({ name, severity, reaction }) => (
              <li key={name} className="mt-2">
                <p className="type-body-lg font-bold">
                  {name}
                  {severity && ` — ${severity}`}
                </p>
                {reaction && <p className="type-body-sm">Reaction: {reaction}</p>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
