import { inflateSync } from "node:zlib";

// Reads back what a PDF says, page by page, for tests. Enough for the PDFs this app draws itself
// (react-pdf with the built-in Helvetica, whose text is stored as Windows-1252 bytes, one
// operator per line); not a general PDF reader.

export type PdfPage = { text: string; lines: string[]; fontSizes: number[] };

type Matrix = [number, number, number, number, number, number];
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
/** PDF order: a × b, a applied first. */
const times = (a: Matrix, b: Matrix): Matrix => [
  a[0] * b[0] + a[1] * b[2],
  a[0] * b[1] + a[1] * b[3],
  a[2] * b[0] + a[3] * b[2],
  a[2] * b[1] + a[3] * b[3],
  a[4] * b[0] + a[5] * b[2] + b[4],
  a[4] * b[1] + a[5] * b[3] + b[5],
];
const matrix = (line: string) => line.split(" ").slice(0, 6).map(Number) as Matrix;

const cp1252 = new TextDecoder("windows-1252");
const decode = (array: string) =>
  [...array.matchAll(/<([0-9a-f]*)>/gi)]
    .map(([, digits]) => cp1252.decode(Buffer.from(digits, "hex")))
    .join("");

/** One page's text: runs on the same baseline make one line, lines top to bottom. */
function readPage(body: string): PdfPage {
  const fontSizes: number[] = [];
  const runs: { x: number; y: number; size: number; text: string }[] = [];
  const stack: Matrix[] = [];
  let ctm = IDENTITY;
  let tm = IDENTITY;
  for (const line of body.split("\n")) {
    if (line === "q") stack.push(ctm);
    else if (line === "Q") ctm = stack.pop() ?? IDENTITY;
    else if (line.endsWith(" cm")) ctm = times(matrix(line), ctm);
    else if (line.endsWith(" Tm")) tm = matrix(line);
    else if (line.endsWith(" Tf")) fontSizes.push(Number(line.split(" ")[1]));
    else if (line.endsWith(" TJ")) {
      const at = times(tm, ctm);
      const size = fontSizes.at(-1) ?? 0;
      runs.push({ x: at[4], y: Math.round(at[5]), size, text: decode(line) });
    }
  }
  const rows = new Map<number, typeof runs>();
  for (const run of runs) rows.set(run.y, [...(rows.get(run.y) ?? []), run]);
  const lines = [...rows.entries()]
    // PDF y grows upwards: the top of the page first.
    .sort(([a], [b]) => b - a)
    .map(([, row]) =>
      row
        .sort((a, b) => a.x - b.x)
        // Pieces of one sentence touch; a gap wider than the text (a table cell) is a space.
        .map((run, i) => {
          const before = row[i - 1];
          const gap = before && run.x - before.x > before.text.length * before.size * 0.62 + 2;
          return gap ? ` ${run.text}` : run.text;
        })
        .join("")
        .replace(/\s+/g, " ")
        .trim(),
    );
  return { text: lines.join(" "), lines, fontSizes };
}

/** Each page's text and every font size it uses. */
export function readPdf(pdf: Buffer): PdfPage[] {
  const raw = pdf.toString("latin1");
  const pages: PdfPage[] = [];
  const streams = /<<((?:(?!>>\s*stream)[\s\S])*?)>>\s*stream\r?\n/g;
  for (let match = streams.exec(raw); match; match = streams.exec(raw)) {
    const length = Number(/\/Length (\d+)/.exec(match[1])?.[1]);
    const start = match.index + match[0].length;
    const bytes = pdf.subarray(start, start + length);
    const body = (/\/FlateDecode/.test(match[1]) ? inflateSync(bytes) : bytes).toString("latin1");
    // Page content is the only kind of stream that sets a font. They come in page order.
    if (/ Tf\n/.test(body)) pages.push(readPage(body));
  }
  const declared = (raw.match(/\/Type \/Page\b/g) ?? []).length;
  if (declared !== pages.length) throw new Error(`Read ${pages.length} of ${declared} pages`);
  return pages;
}

/** Where each phrase first appears in the text, or -1. */
export const positions = (text: string, phrases: string[]) =>
  phrases.map((phrase) => text.indexOf(phrase));
