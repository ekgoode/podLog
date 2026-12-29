// Renders public/favicon.svg into the PNG icons used by the web app manifest
// and iOS home screen. Run once after changing the SVG:
//   node scripts/generate-icons.mjs
// Needs Playwright with Chromium installed (not a project dependency).
import { readFileSync } from "node:fs";
import { chromium } from "playwright";

const svg = readFileSync("public/favicon.svg", "utf8");
const icons = [
  { file: "public/icons/icon-192.png", size: 192, padding: 0, rounded: true },
  { file: "public/icons/icon-512.png", size: 512, padding: 0, rounded: true },
  // iOS draws its own rounded corners, so give it a full-bleed square.
  { file: "public/icons/apple-touch-icon.png", size: 180, padding: 0, rounded: false },
  // Maskable icons get cropped to a circle or squircle; the art already sits
  // inside the middle 80% safe zone, so it only needs a full-bleed background.
  { file: "public/icons/icon-maskable-512.png", size: 512, padding: 0, rounded: false },
];

const browser = await chromium.launch();
const page = await browser.newPage();
for (const { file, size, padding, rounded } of icons) {
  const art = rounded ? svg : svg.replace('rx="112" ', "");
  const inner = Math.round(size * (1 - padding * 2));
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0;background:${rounded ? "transparent" : "#1f1b2e"};display:grid;place-items:center;width:${size}px;height:${size}px">
    <div style="width:${inner}px;height:${inner}px">${art.replace("<svg ", `<svg width="${inner}" height="${inner}" `)}</div></body></html>`);
  await page.screenshot({ path: file, omitBackground: rounded, clip: { x: 0, y: 0, width: size, height: size } });
  console.log("wrote", file);
}
await browser.close();
