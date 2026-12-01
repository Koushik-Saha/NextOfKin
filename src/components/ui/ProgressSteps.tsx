"use client";

import { cx, focusRing } from "./cx";

type ProgressStepsProps = {
  steps: readonly [string, string, string, string, string];
  /** 1 to 5. */
  current: 1 | 2 | 3 | 4 | 5;
  onGoTo: (step: number) => void;
};

export function ProgressSteps({ steps, current, onGoTo }: ProgressStepsProps) {
  return (
    <nav aria-label="Progress">
      <div className="type-banner flex items-baseline justify-between gap-4 font-bold">
        <p>
          Step {current} of 5 — {steps[current - 1]}
        </p>
        <p className="text-primary-dark">{current * 20}%</p>
      </div>
      <ol className="flex gap-1">
        {steps.map((name, index) => {
          const step = index + 1;
          const bar = cx(
            "block h-1.5 w-full rounded-[3px]",
            step <= current ? "bg-primary" : "bg-border-strong",
          );
          // Future steps use border-strong: the doc's panel is almost invisible on the page background.
          // Owner decision, 2026-12-01.
          // The bar is 6px; its 48px box is the touch target.
          const box = "flex min-h-(--target-child) w-full items-center";
          return (
            <li key={name} className="flex-1" aria-current={step === current ? "step" : undefined}>
              {step < current ? (
                <button type="button" onClick={() => onGoTo(step)} className={cx(box, focusRing)}>
                  <span className={bar} />
                  <span className="sr-only">
                    Go back to step {step}, {name}
                  </span>
                </button>
              ) : (
                <span className={box}>
                  <span className={bar} />
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
