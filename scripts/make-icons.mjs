// Draws the app icons from the brand mark (the landing page's heart in a rounded square), in the
// token colors. Run once after changing the mark or the colors: `node scripts/make-icons.mjs`.
// The PNGs it writes are committed; nothing runs this at build time.
import { readFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";

const root = path.resolve(import.meta.dirname, "..");
const css = readFileSync(path.join(root, "src/app/globals.css"), "utf8");
const token = (name) => {
  const found = new RegExp(`--color-${name}:\\s*(#[0-9A-Fa-f]{6})`).exec(css);
  if (!found) throw new Error(`No --color-${name} in globals.css`);
  return found[1];
};
const BRAND = token("primary-dark");
const MARK = token("card");

// lucide "heart", on a 24-unit grid.
const HEART =
  "M2 9.5a5.5 5.5 0 0 1 9.591-3.676.56.56 0 0 0 .818 0A5.49 5.49 0 0 1 22 9.5c0 2.29-1.5 4-3 5.5l-5.492 5.313a2 2 0 0 1-3 .019L5 15c-1.5-1.5-3-3.2-3-5.5";

/**
 * `heart` is the share of the side the heart spans. `radius` rounds the tile; 0 fills the square,
 * for maskable and Apple icons, which the phone itself crops.
 */
function svg(size, { heart, radius }) {
  const scale = (size * heart) / 20; // the heart is 20 units wide
  const offset = (size - 24 * scale) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <rect width="${size}" height="${size}" rx="${size * radius}" fill="${BRAND}"/>
  <path transform="translate(${offset} ${offset + scale * 0.5}) scale(${scale})" d="${HEART}" fill="${MARK}" stroke="${MARK}" stroke-width="2" stroke-linejoin="round"/>
</svg>`;
}

const icons = [
  // "any": the rounded tile, as on the landing page.
  ["icon-192.png", 192, { heart: 0.5, radius: 0.22 }],
  ["icon-512.png", 512, { heart: 0.5, radius: 0.22 }],
  // Maskable: full bleed, the heart well inside the 80% safe circle.
  ["maskable-512.png", 512, { heart: 0.42, radius: 0 }],
  // iPhone home screens round the corners themselves and paint transparency black.
  ["apple-touch-icon.png", 180, { heart: 0.5, radius: 0 }],
];

for (const [name, size, look] of icons) {
  await sharp(Buffer.from(svg(size, look)))
    .png({ compressionLevel: 9 })
    .toFile(path.join(root, "public/icons", name));
  console.log(`public/icons/${name}`);
}
