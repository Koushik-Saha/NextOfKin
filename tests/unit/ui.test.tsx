import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Banner } from "@/components/ui/Banner";
import { Btn } from "@/components/ui/Btn";
import { AllergiesSection, CardSection } from "@/components/ui/CardSection";
import { DialogSheet, typedConfirmMatches } from "@/components/ui/Dialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { Field } from "@/components/ui/Field";
import { ListRow } from "@/components/ui/ListRow";
import { PhotoSlot } from "@/components/ui/PhotoSlot";
import { ProgressSteps } from "@/components/ui/ProgressSteps";
import { formatLinkExpiry, ShareSheet } from "@/components/ui/ShareSheet";
import { Skeleton } from "@/components/ui/Skeleton";
import { StatusChip } from "@/components/ui/StatusChip";
import { isVerbObject } from "@/components/ui/verb-object";

const noop = () => {};
const html = (element: ReactElement) => renderToStaticMarkup(element);
const text = (element: ReactElement) =>
  html(element)
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
/** Class list of the first matching tag, so "bg-call" never matches "bg-call-bg". */
const classes = (markup: string, tag: string) =>
  new RegExp(`<${tag}\\b[^>]*class="([^"]*)"`).exec(markup)?.[1].split(" ") ?? [];

describe("Btn", () => {
  it.each([
    ["primary", ["bg-primary", "text-white", "shadow-raised", "pressed:bg-primary-dark"]],
    ["call", ["bg-call", "text-white", "pressed:bg-success-text"]],
    ["alert-solid", ["bg-alert", "text-white", "pressed:bg-alert-text"]],
    [
      "secondary",
      ["bg-card", "text-primary-dark", "border-[1.5px]", "border-primary", "pressed:bg-panel"],
    ],
    ["danger", ["bg-card", "text-danger", "border-[1.5px]", "border-danger", "pressed:bg-panel"]],
    ["disabled", ["bg-panel", "text-disabled-text"]],
  ] as const)("%s matches the design doc", (variant, expected) => {
    const markup = html(<Btn variant={variant} label="Delete card" />);
    expect(classes(markup, "button")).toEqual(
      expect.arrayContaining([...expected, "rounded-button"]),
    );
    expect(markup).toContain("Delete card");
  });

  it("is 52px on child screens, 56px on senior screens, 60px for hero actions", () => {
    expect(classes(html(<Btn label="Save" />), "button")).toContain("min-h-[52px]");
    expect(classes(html(<Btn label="Save" surface="senior" />), "button")).toContain(
      "min-h-(--target-senior)",
    );
    expect(classes(html(<Btn label="Save" hero />), "button")).toContain("min-h-[60px]");
  });

  it("disabled: no shadow, no pressed state, not tappable", () => {
    for (const element of [
      <Btn key="a" variant="disabled" label="Save" />,
      <Btn key="b" disabled label="Save" />,
    ]) {
      const markup = html(element);
      expect(markup).toMatch(/<button[^>]* disabled=""/);
      expect(markup).not.toMatch(/shadow-raised|pressed:/);
    }
  });

  it("child loading: label becomes Working… and the button is marked busy", () => {
    const markup = html(<Btn label="Save" loading />);
    expect(markup).toContain("Working…");
    expect(markup).not.toContain(">Save<");
    expect(markup).toContain('aria-disabled="true"');
    expect(markup).not.toContain("pressed:");
  });

  it("senior loading: the label stays and the status goes below the button", () => {
    expect(html(<Btn label="Send request" surface="senior" loading />)).toMatch(
      /Send request<\/span><\/button><p role="status"[^>]*>Working…<\/p>/,
    );
  });

  it("a blocked call link cannot be followed", () => {
    expect(html(<Btn variant="call" label="Call Sarah" href="tel:+12135550119" />)).toContain(
      "href=",
    );
    expect(
      html(<Btn variant="call" label="Call Sarah" href="tel:+12135550119" loading />),
    ).not.toContain("href=");
  });

  it("call always carries a phone icon and a label", () => {
    const markup = html(<Btn variant="call" label="Call Sarah" />);
    expect(markup).toContain("lucide-phone");
    expect(markup).toContain("Call Sarah");
  });

  it.each(["Yes", "yes, delete", "OK then", "Confirm it", "Delete", " Delete "])(
    "rejects %j as destructive",
    (label) => {
      expect(isVerbObject(label)).toBe(false);
      expect(() => html(<Btn variant="danger" label={label as "a b"} />)).toThrow("verb + object");
    },
  );

  it("accepts a verb and its object", () => {
    expect(isVerbObject("Delete Margaret’s profile")).toBe(true);
  });
});

describe("StatusChip", () => {
  it.each([
    ["ok", "lucide-check", "Checked in", "bg-call-bg", "text-success-text"],
    ["pending", "lucide-clock", "Pending", "bg-warning-bg", "text-warning-text"],
    ["missed", "lucide-x", "Missed", "bg-alert-bg", "text-alert-text"],
  ] as const)("%s pairs an icon with a word", (status, icon, word, fill, color) => {
    const markup = html(<StatusChip status={status} />);
    expect(classes(markup, "svg")).toContain(icon);
    expect(text(<StatusChip status={status} />)).toBe(word);
    expect(classes(markup, "span")).toEqual(expect.arrayContaining([fill, color]));
  });

  it("neutral pairs an icon with its required label", () => {
    const chip = <StatusChip status="neutral" label="Viewer" />;
    expect(html(chip)).toContain("<svg");
    expect(text(chip)).toBe("Viewer");
  });

  it("an empty label falls back to the word, never to color alone", () => {
    expect(text(<StatusChip status="missed" label="" />)).toBe("Missed");
  });
});

describe("Field", () => {
  it("always shows its label, tied to the input", () => {
    const markup = html(<Field label="Full name" />);
    const id = /<label for="([^"]+)"/.exec(markup)?.[1];
    expect(markup).toContain(`<input id="${id}"`);
    expect(text(<Field label="Full name" />)).toBe("Full name");
  });

  it("error: 2px alert border, icon and message, announced and linked to the input", () => {
    const markup = html(
      <Field label="Email" error="Enter the full email address." hint="We never share it." />,
    );
    expect(classes(markup, "input")).toEqual(expect.arrayContaining(["border-2", "border-alert"]));
    expect(classes(markup, "input")).not.toContain("border-border-strong");
    expect(markup).toContain('aria-invalid="true"');
    expect(markup).toMatch(
      /<p id="[^"]+-error" role="alert" class="[^"]*text-alert-text[^"]*"><svg[^>]*triangle-alert/,
    );
    expect(markup).toContain("Enter the full email address.");
    const [errorId, hintId] = /aria-describedby="([^"]+)"/.exec(markup)![1].split(" ");
    expect(markup).toContain(`<p id="${errorId}"`);
    expect(markup).toContain(`<p id="${hintId}"`);
  });

  it("no error: no alert styling at all", () => {
    expect(html(<Field label="Email" hint="Hint" />)).not.toMatch(/alert|aria-invalid/);
  });

  it("is 54px, 48px compact, 56px senior", () => {
    expect(classes(html(<Field label="A" />), "input")).toContain("min-h-[54px]");
    expect(classes(html(<Field label="A" compact />), "input")).toContain("min-h-(--target-child)");
    expect(classes(html(<Field label="A" compact surface="senior" />), "input")).toContain(
      "min-h-(--target-senior)",
    );
  });
});

describe("Banner", () => {
  it("an unresolved alert ignores onDismiss, even when types are bypassed", () => {
    const props = { kind: "alert", onDismiss: noop } as unknown as Parameters<typeof Banner>[0];
    expect(html(<Banner {...props}>No check-in today</Banner>)).not.toContain("Dismiss");
  });

  it("a resolved alert, and the calmer kinds, can be dismissed", () => {
    expect(
      html(
        <Banner kind="alert" resolved onDismiss={noop}>
          Done
        </Banner>,
      ),
    ).toContain("Dismiss");
    expect(
      html(
        <Banner kind="info" onDismiss={noop}>
          Hi
        </Banner>,
      ),
    ).toContain("Dismiss");
  });

  it("alert text is bold alert-text on alert-bg", () => {
    expect(classes(html(<Banner kind="alert">Missed</Banner>), "div")).toEqual(
      expect.arrayContaining([
        "bg-alert-bg",
        "text-alert-text",
        "font-bold",
        "border-2",
        "border-alert",
      ]),
    );
  });
});

describe("CardSection", () => {
  it.each([null, undefined, ""])("states a missing value (%j) as Not recorded", (value) => {
    expect(
      text(<CardSection label="Directives" icon={null} rows={[{ label: "DNR", value }]} />),
    ).toContain("DNR Not recorded");
  });

  it("allergies carry the tag, the 2px alert border and the fill", () => {
    const markup = html(
      <AllergiesSection allergies={[{ name: "Penicillin", severity: "Severe" }]} />,
    );
    expect(markup).toContain("TELL STAFF FIRST");
    expect(markup).toContain("border-2 border-alert bg-alert-bg");
    expect(markup).toContain("Penicillin — Severe");
  });

  it("an empty allergy list is stated, not blank", () => {
    expect(text(<AllergiesSection allergies={[]} />)).toContain("Not recorded");
  });
});

describe("ListRow", () => {
  it("inactive rows stay visible and say so in words", () => {
    const row = <ListRow title="Ibuprofen" inactive />;
    expect(text(row)).toBe("Ibuprofen Inactive");
    expect(html(row)).toContain("text-muted");
    expect(html(row)).not.toContain("text-disabled-text");
  });

  it("only shows a chevron when it can be tapped", () => {
    expect(html(<ListRow title="A" onClick={noop} />)).toContain("chevron-right");
    expect(html(<ListRow title="A" />)).not.toContain("chevron-right");
  });
});

describe("Dialog", () => {
  const base = { consequence: "This cannot be undone.", onConfirm: noop, onCancel: noop };

  it.each([
    ["confirm-destructive", "Remove Ana"],
    ["senior", "Send request"],
  ] as const)("%s: consequence first, then Cancel, then the action", (variant, confirmLabel) => {
    const content = text(<DialogSheet {...base} variant={variant} confirmLabel={confirmLabel} />);
    expect(content).toBe(`This cannot be undone. Cancel ${confirmLabel}`);
  });

  it("senior: nothing red, and no type under 20px", () => {
    const markup = html(<DialogSheet {...base} variant="senior" confirmLabel="Send request" />);
    expect(markup).not.toMatch(/danger|alert/);
    expect(markup.match(/type-[\w-]+/g)!.every((type) => type.startsWith("type-senior-"))).toBe(
      true,
    );
  });

  it("typed-confirm starts locked", () => {
    const markup = html(
      <DialogSheet {...base} variant="typed-confirm" word="DELETE" confirmLabel="Delete profile" />,
    );
    expect(markup).toMatch(/<button[^>]* disabled=""[^>]*><span>Delete profile/);
    expect(markup).toContain("Type DELETE to confirm");
  });

  it.each([
    ["DELETE", true],
    ["delete", false],
    ["DELETE ", false],
    ["DELET", false],
    ["", false],
  ])("typing %j unlocks: %j", (typed, expected) => {
    expect(typedConfirmMatches(typed, "DELETE")).toBe(expected);
  });

  it("an empty word never unlocks", () => {
    expect(typedConfirmMatches("", "")).toBe(false);
  });
});

describe("ProgressSteps", () => {
  const steps = ["Profile", "Card", "Meds", "Contacts", "Family"] as const;

  it("states the step in words, and only completed steps are tappable", () => {
    const element = <ProgressSteps steps={steps} current={3} onGoTo={noop} />;
    const markup = html(element);
    expect(text(element)).toContain("Step 3 of 5 — Meds 60%");
    expect(markup.match(/<button/g)).toHaveLength(2);
    expect(markup.match(/bg-primary"/g)).toHaveLength(3);
    expect(markup.match(/bg-border-strong"/g)).toHaveLength(2);
  });

  it("has nothing to tap on step 1", () => {
    expect(html(<ProgressSteps steps={steps} current={1} onGoTo={noop} />)).not.toContain(
      "<button",
    );
  });
});

describe("ShareSheet", () => {
  it("states the expiry in words, in the given time zone", () => {
    const instant = new Date("2026-12-31T02:00:00Z");
    expect(formatLinkExpiry(instant, "America/Los_Angeles")).toBe("Link expires Dec 30, 2026");
    expect(formatLinkExpiry(instant, "UTC")).toBe("Link expires Dec 31, 2026");
  });

  it("has four rows, each an icon with a label, and a verb + object revoke", () => {
    const sheet = (
      <ShareSheet
        expiresAt={new Date(0)}
        timeZone="UTC"
        onCopy={noop}
        onShowQr={noop}
        onPrint={noop}
        onRevoke={noop}
      />
    );
    for (const label of ["Copy link", "Show QR", "Print / PDF", "Revoke link"])
      expect(text(sheet)).toContain(label);
    expect(html(sheet).match(/<button[^>]*><svg/g)).toHaveLength(4);
    expect(isVerbObject("Revoke link")).toBe(true);
  });
});

describe("EmptyState, PhotoSlot, Skeleton", () => {
  it("EmptyState has exactly one button", () => {
    const markup = html(
      <EmptyState sentence="Nothing yet." actionLabel="Add medication" onAction={noop} />,
    );
    expect(markup.match(/<button/g)).toHaveLength(1);
  });

  it("PhotoSlot says each state in words or alt text", () => {
    expect(text(<PhotoSlot state="empty" onAdd={noop} />)).toBe("Add");
    expect(text(<PhotoSlot state="uploading" progress={42.4} />)).toBe("42%");
    expect(text(<PhotoSlot state="uploading" progress={140} />)).toBe("100%");
    expect(html(<PhotoSlot state="uploaded" src="/a.png" alt="Margaret" />)).toContain(
      'alt="Margaret"',
    );
    expect(text(<PhotoSlot state="failed" onRetry={noop} />)).toBe("Retry");
  });

  it("Skeleton announces loading and hides its shapes from screen readers", () => {
    for (const shape of ["card", "list"] as const) {
      expect(text(<Skeleton shape={shape} />)).toBe("Loading…");
      expect(html(<Skeleton shape={shape} />)).toContain('aria-hidden="true"');
    }
  });
});
