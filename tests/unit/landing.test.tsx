import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import LandingPage from "@/app/(public)/page";
import PrivacyPage from "@/app/(public)/privacy/page";
import { DOWNLOAD_SECONDS } from "@/lib/storage";
import { PURGE_DAYS } from "@/server/deletion";
import { EMAILED_LINK_SECONDS } from "@/server/exports";
import { SHARE_DAYS } from "@/server/share-links";

// S01 and S02 (Step 18): the words, to the letter, and the promises held to the code.

/** What a reader sees: tags gone, entities and spacing as text. */
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
const landing = renderToStaticMarkup(<LandingPage />);
const privacy = renderToStaticMarkup(<PrivacyPage />);

describe("S01 landing", () => {
  it("has the three disclaimers verbatim, in the footer", () => {
    const footer = /<footer[\s\S]*<\/footer>/.exec(landing)![0];
    expect(text(footer)).toContain(
      "Not a medical device. Not a substitute for 911. Not medical advice.",
    );
  });

  it("makes the promise, says how it works, and asks for nothing", () => {
    const words = text(landing);
    expect(words).toContain("Everything about Mom or Dad — in 60 seconds.");
    expect(words).toContain(
      "The emergency card, medication list and daily check-in your family shares — set up once, by you.",
    );
    const order = [
      "Free for one parent. Your family’s information is never sold.",
      "Create your parent's card",
      "Add your parent",
      "Name, conditions, allergies, doctors.",
      "Add medications & contacts",
      "The list nobody can find in a crisis — kept current.",
      "Invite your family",
      "Everyone sees the same card. Mom just taps “I’m OK.”",
      "Read our privacy promises",
    ].map((phrase) => words.indexOf(phrase));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    // The headline uses the Display style (28/36).
    expect(landing).toMatch(/<h1 class="type-display[^"]*">Everything about Mom or Dad/);
    // No form, no email box, no dialog.
    expect(landing).not.toMatch(/<(form|input|dialog)\b/);
    expect(landing).toContain('href="/login?next=/dashboard/parents/new/1"');
    expect(landing).toContain('href="/privacy"');
  });
});

describe("S02 privacy", () => {
  it("has the four sections, in order", () => {
    const headings = [...privacy.matchAll(/<h2[^>]*>([\s\S]*?)<\/h2>/g)].map(([, inner]) =>
      text(inner).trim(),
    );
    expect(headings).toEqual([
      "What we store",
      "How it is protected",
      "Who can see it",
      "Your rights",
    ]);
    expect(privacy).toContain('href="/login?next=/dashboard/parents/new/1"');
    expect(privacy).not.toMatch(/<(form|input|dialog)\b/);
  });

  it("promises only what the code does", () => {
    const words = text(privacy);
    expect(words).toContain("Amazon S3, encryption at rest");
    expect(words).toContain("written to an audit log");
    expect(words).toContain("We never sell data and show no advertising.");
    expect(words).toContain("hard-deleted — purged, not just hidden");
    // The numbers in the copy are the numbers in the code.
    expect(words).toContain(`${PURGE_DAYS} days later every record and file is hard-deleted`);
    expect(words).toContain(`Share links stop working after ${SHARE_DAYS} days`);
    expect(words).toContain(`after ${DOWNLOAD_SECONDS / 60} minutes`);
    expect(words).toContain(`or ${EMAILED_LINK_SECONDS / 3600} hours for an export we email you`);
    // Step 24: the alert history keeps who was told (Step 13), so an account's name is not erased
    // at once, and the page says so. Sentry and Umami are named.
    expect(words).not.toContain("your name, email and phone number are erased");
    expect(words).toContain("Your name stays only in your parent’s alert history");
    expect(words).toContain("Error reports go to Sentry");
    expect(words).toContain("It never runs on your parent’s pages or on a shared card.");
  });

  it("is short and plain: no sentence over 40 words, no legalese", () => {
    const body = text(/<main[\s\S]*<\/main>/.exec(privacy)![0]);
    for (const sentence of body.split(/(?<=[.:;])\s+/))
      expect(sentence.split(" ").length, sentence).toBeLessThanOrEqual(40);
    expect(body).not.toMatch(
      /\b(hereby|herein|pursuant|whereas|notwithstanding|third[- ]party)\b/i,
    );
  });
});
