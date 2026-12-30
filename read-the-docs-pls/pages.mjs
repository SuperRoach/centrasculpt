import { paletteGuide } from "./palette.mjs";
import { highlightCards } from "./highlights.mjs";
import { readFile } from "node:fs/promises";

const read = file => readFile(new URL(file, import.meta.url), "utf8");
export const pages = JSON.parse(await read("content.json"));
export const shots = JSON.parse(await read("screenshots/manifest.json"));
export const groups = [...new Set(pages.map(page => page.group))];
export const esc = s => s.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");

const byName = new Map(shots.map(shot => [shot.name, shot]));
// The source caption explains the step. The manifest describes the actual image.
function figure(_, name, caption) {
  const shot = byName.get(name);
  if (!shot || !caption.trim()) throw Error("Missing screenshot or caption for " + name);
  const { width, height, kind, scale } = shot;
  const path = "screenshots/" + name + ".png";
  const display = Math.min(width, Math.round(width / scale * (kind === "controls" ? 1.5 : 1)));
  return `<figure class="screenshot ${kind}" style="--shot-width:${display}px">
    <a href="${path}" data-zoom aria-label="Enlarge image. ${esc(shot.caption)}">
      <img src="${path}" width="${width}" height="${height}" alt="${esc(shot.caption)}" loading="lazy">
    </a>
    <figcaption>${caption}</figcaption>
  </figure>`;
}

for (const page of pages) {
  if (page.tutorial) page.body = await read("tutorials/" + page.id + ".html");
  if (page.id === "tool-wheel") page.body = page.body.replace("<div data-wheel-guide></div>", paletteGuide());
  if (page.id === "index") {
    page.body = page.body.replace('<div data-highlights></div>', highlightCards(byName));
    const cards = pages.filter(p => p.tutorial).map(p => {
      const { name, width, height } = byName.get(p.image);
      return `<a href="${p.id}.html">
        <img src="screenshots/${name}.png" width="${width}" height="${height}" alt="">
        <b>${esc(p.title)}</b>${p.id === "quick-start" ? "<span>Two bumps for eyes, one scoop for a mouth. Try lifting just one corner of the smile. A mouse or trackpad will do.</span>" : ""}
      </a>`;
    });
    page.body = page.body.replace('<div class="cards" data-tutorials></div>', '<div class="cards">' + cards.join("") + '</div>');
  }
  if (page.id === "all-guides") {
    for (const group of groups) {
      const links = pages.filter(p => p.group === group && p !== page).map(p =>
        `<li><a href="${p.id}.html">${p.id === "index" ? "Projects" : esc(p.title)}</a></li>`);
      page.body += `<h2>${esc(group)}</h2><ul>${links.join("")}</ul>`;
    }
  }
  page.body = page.body.replace(/<figure data-shot="([\w-]+)">([\s\S]*?)<\/figure>/g, figure);
}
