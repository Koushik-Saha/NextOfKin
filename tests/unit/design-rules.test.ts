import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(file, "utf8");
const sources = readdirSync("src/components", { recursive: true, encoding: "utf8" })
  .filter((file) => /\.(tsx?|css)$/.test(file))
  .map((file) => path.join("src/components", file));
const tokens = (css: string) =>
  Object.fromEntries(
    [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(
      ([, name, value]) => [name, value.replace(/\s+/g, " ")],
    ),
  );

// The docs may be kept out of the repository, in which case CI has nothing to compare with.
describe.skipIf(!existsSync("docs/tokens.css"))("globals.css against the docs", () => {
  it("has every token in tokens.css, with exactly the same value, and no others", () => {
    expect(tokens(read("src/app/globals.css"))).toEqual(tokens(read("docs/tokens.css")));
  });

  it("starts with the Tailwind v4 snippet, verbatim", () => {
    const snippet = /```css\n([\s\S]*?)```/.exec(read("docs/tailwind-theme-snippet.md"))![1];
    expect(read("src/app/globals.css").startsWith(snippet)).toBe(true);
  });
});

describe("components", () => {
  it("are actually being scanned", () => {
    expect(sources.length).toBeGreaterThanOrEqual(12);
  });

  it.each(sources)("%s hard-codes no colors", (file) => {
    const code = read(file);
    expect(code).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(code).not.toMatch(/\b(rgba?|hsla?|oklch|oklab)\(/i);
    expect(code).not.toMatch(
      /-(red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|slate|gray|zinc|neutral|stone)-\d{2,3}\b/,
    );
  });

  it.each(sources)("%s has no password input", (file) => {
    expect(read(file)).not.toMatch(/type=["']password["']/);
  });

  it("reserve TELL STAFF FIRST for the allergies section", () => {
    const users = sources.filter((file) => />\s*TELL STAFF FIRST\s*</.test(read(file)));
    expect(users).toEqual([path.join("src/components/ui/CardSection.tsx")]);
  });
});
