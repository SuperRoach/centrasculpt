// Rebuild the checked-in Pliant artwork with the same paths and fonts as the editor.
import { mkdir, writeFile } from "node:fs/promises";
import { chromium } from "@playwright/test";
import { markSvg } from "../src/pliant-mark.js";
import { buildGuide, font } from "./brand-guide.mjs";
import { writeBrandKit } from "./brand-kit.mjs";

const forest = "#254b43";
const sprout = "#d4edb0";
const paper = "#fbfcf8";
function symbol(size, x, y, dark = true) {
  return markSvg
    .replace('width="36" height="36"', `width="${size}" height="${size}" x="${x}" y="${y}"`)
    .replace("var(--pliant-ink, #254b43)", dark ? sprout : forest)
    .replace("var(--pliant-glint, #fbfcf8)", dark ? forest : paper);
}
function tile(size, radius) {
  const inset = (512 - size) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="${radius}" fill="${forest}"/>
  ${symbol(size, inset, inset)}
</svg>\n`;
}
const app = tile(400, 112);
const form = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256">
  <path d="M46 8h110l70 70v148q0 22-22 22H46q-20 0-20-22V30Q26 8 46 8Z" fill="${paper}" stroke="${forest}" stroke-width="8" stroke-linejoin="round"/>
  <path d="M156 8v50q0 20 20 20h50" fill="#c3e0c8" stroke="${forest}" stroke-width="8" stroke-linejoin="round"/>
  ${symbol(96, 59, 67, false)}
  <rect x="11" y="179" width="232" height="59" rx="12" fill="${forest}"/>
  <path d="M54 225v-32h25m-25 16h20m27-16h9q9 0 9 9v14q0 9-9 9h-9q-9 0-9-9v-14q0-9 9-9Zm34 32v-32h16c14 0 14 18 0 18h-16m14 0 12 14m14 0v-32l14 19 14-19v32" fill="none" stroke="${paper}" stroke-width="6" stroke-linejoin="round"/>
</svg>\n`;

// Offset outlines suggest the contours of a sculpted surface.
function contours() {
  return Array.from(
    { length: 18 },
    (_, i) =>
      `<path d="M-80 ${630 - i * 25} C${180 - i * 14} ${640 - i * 28} ${215 - i * 9} ${450 - i * 19} ${176 - i * 9} ${323 - i * 17} S${197 - i * 2} ${60 - i * 17} ${389 - i * 9} ${-20 - i * 14}" />`,
  ).join("");
}
const displayFont = `@font-face{font-family:Space;src:url(data:font/woff2;base64,${await font("space-grotesk")});font-weight:300 700}`;
const card = `<style>
  ${displayFont}
  @font-face{font-family:DM;src:url(data:font/woff2;base64,${await font("dm-sans")});font-weight:100 1000}
  body { margin:0; background:${forest}; color:${paper}; display:grid; height:100vh; place-content:center; text-align:center }
  .map { position:absolute; inset:0 }
  h1 { display:flex; align-items:center; gap:32px; margin:0; font:700 178px/1 Space; letter-spacing:-.055em }
  p { margin:31px 0 0; font:500 37px/1.2 DM; letter-spacing:-.025em; color:#e1f0db }
</style>
<svg class="map" width="1200" height="630" fill="none" stroke="${sprout}" stroke-width="2.5" opacity=".29">
  <g id="lines">${contours()}</g><use href="#lines" transform="translate(1200 630) rotate(180)"/>
</svg>
<h1>${symbol(192, 0, 0)}Pliant</h1>
<p>3D sculpting in your browser and VR</p>`;

const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
});
try {
  const page = await browser.newPage();
  const render = async (name, html, width, height = width) => {
    await page.setViewportSize({ width, height });
    await page.setContent(
      `<!doctype html><style>body{margin:0}body>svg{display:block}</style>${html}`,
    );
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `public/${name}.png`, omitBackground: true });
  };
  await writeFile("public/favicon.svg", tile(454, 112));
  await writeFile("public/icons/pliant.svg", app);
  await writeFile("public/icons/pliant-mark.svg", symbol(512, 0, 0, false));
  await writeFile("public/icons/pliant-mark-light.svg", symbol(512, 0, 0));
  await writeFile("public/icons/form.svg", form);
  await render("icons/pliant-192", app, 192);
  await render("icons/pliant-512", app, 512);
  await render("icons/pliant-maskable", tile(352, 0), 512);
  await render("icons/apple-touch-icon", tile(386, 0), 180);
  await render("icons/form-256", form, 256);
  await render("pliant-share", card, 1200, 630);
  for (const dark of [false, true]) {
    const logo = `<style>
      ${displayFont}
      body { height:100vh; display:flex; align-items:center; justify-content:center; gap:72px;
             font:700 396px/1 Space; letter-spacing:-.055em; color:${dark ? paper : "#233c3a"} }
      </style>${symbol(456, 0, 0, dark)}Pliant`;
    await render(dark ? "pliant-logo-light" : "pliant-logo", logo, 1600, 512);
  }
} finally {
  await browser.close();
}

const guide = await buildGuide();
await writeFile("docs/brand.html", guide);
await mkdir("work", { recursive: true });
await writeFile("work/Pliant Brand Guide.html", guide);
await writeBrandKit(guide);
