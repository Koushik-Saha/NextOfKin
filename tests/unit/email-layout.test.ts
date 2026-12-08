import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { exportReadyEmail } from "@/lib/email/export-ready-email";
import { EMAIL_COLORS, EMAIL_DISCLAIMER, renderEmail } from "@/lib/email/layout";
import { magicLinkEmail } from "@/lib/email/magic-link-email";

const css = readFileSync(path.join(process.cwd(), "src/app/globals.css"), "utf8");

describe("the email layout", () => {
  it.each(Object.entries(EMAIL_COLORS))(
    "copies --color-%s exactly from the design tokens",
    (name, hex) => {
      const token = new RegExp(`--color-${name}:\\s*(#[0-9A-Fa-f]{6});`).exec(css);
      expect(token?.[1].toUpperCase()).toBe(hex.toUpperCase());
    },
  );

  const html = renderEmail({
    preview: "Preview <line>",
    label: { text: "Missed check-in", tone: "alert" },
    heading: "No check-in from <Margaret>",
    paragraphs: ["Due 9:00 AM & grace ended 11:00 AM."],
    action: { text: "Open the alert", url: "https://x.test/?a=1&b=<\"'" },
    notes: ["A quiet note"],
  });

  it("uses only inline styles and token colours, no CSS variables or style blocks", () => {
    expect(html).not.toMatch(/var\(|<style/);
    const hexes = new Set(html.match(/#[0-9A-Fa-f]{6}\b/g));
    const allowed = new Set(Object.values(EMAIL_COLORS).map((hex) => hex.toUpperCase()));
    for (const hex of hexes) expect(allowed).toContain(hex.toUpperCase());
  });

  it("escapes every piece of text and the link", () => {
    expect(html).not.toMatch(/<Margaret>|<line>|b=<|&b=| & grace/);
    expect(html).toContain("No check-in from &#60;Margaret&#62;");
  });

  it("names the status in words, has one button, the preview, and the disclaimer", () => {
    expect(html).toContain(">Missed check-in</span>");
    expect(html.match(/<a /g)).toHaveLength(1);
    expect(html).toContain(">Open the alert</a>");
    expect(html).toContain("Preview &#60;line&#62;");
    expect(html).toContain(EMAIL_DISCLAIMER);
    expect(html).toMatch(/^<!DOCTYPE html>/);
  });

  it("leaves out the label and the button when there are none", () => {
    const plain = renderEmail({ preview: "p", heading: "h", paragraphs: ["b"] });
    expect(plain).not.toMatch(/<a |text-transform:uppercase/);
  });
});

describe("every email uses it", () => {
  it("the sign-in link", () => {
    const { html } = magicLinkEmail("a@example.com", "https://x.test/l", 15);
    expect(html).toContain(">Sign in to NextOfKin</a>");
    expect(html).toContain(EMAIL_DISCLAIMER);
  });
  it("the export", () => {
    const { html } = exportReadyEmail({
      to: "a@example.com",
      name: "Margaret Ellis",
      link: "https://x.test/e",
      expiresAt: new Date("2026-12-08T10:00:00Z"),
    });
    expect(html).toContain(">Export ready</span>");
    expect(html).toContain(">Download the export</a>");
    expect(html).toContain("2026-12-08 10:00 UTC");
  });
});
