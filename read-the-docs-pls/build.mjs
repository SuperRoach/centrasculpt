import { existsSync } from "node:fs";
import { writeFile, mkdir, rm, copyFile, cp, appendFile } from "node:fs/promises";
import { socialHead } from "../scripts/social-head.mjs";
import { markSvg } from "../src/pliant-mark.js";
import { pages, groups, esc } from "./pages.mjs";
const out = new URL("./dist/", import.meta.url);
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

for (const [i, page] of pages.entries()) {
  const nav = groups
    .map(
      (group) =>
        `<div class="nav-group"><p>${esc(group)}</p>${pages
          .filter((p) => p.group === group)
          .map(
            (p) =>
              `<a href="${p.id}.html" ${p.id === page.id ? 'aria-current="page"' : ""}>${esc(p.title)}</a>`,
          )
          .join("")}</div>`,
    )
    .join("");
  const sections = [];
  let heading = 0;
  const body = page.body.replace(/<h2(?: id="([^"]+)")?>(.*?)<\/h2>/g, (_, id, text) => {
    const anchor = id || "section-" + (++heading);
    sections.push(`<a href="#${anchor}">${text}</a>`);
    return `<h2 id="${anchor}">${text}</h2>`;
  });
  const toc = sections.join("");
  const adjacent = (p, label) =>
    p ? `<a href="${p.id}.html"><small>${label}</small>${esc(p.title)}</a>` : "<span></span>";
  const title = page.id === "index" ? "Pliant field guide" : `${page.title} · Pliant field guide`;
  const { head, fileName, oembed } = socialHead({
    title,
    description: page.description,
    path: `read-the-docs/${page.id}.html`,
  });
  const html = `<!doctype html><html lang="en-AU"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark">
<title>${esc(title)}</title>
${head}
<link rel="icon" href="favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="apple-touch-icon.png">
<link rel="stylesheet" href="style.css"><link rel="stylesheet" href="pagefind/pagefind-component-ui.css"><script src="theme.js"></script><script src="pagefind/pagefind-component-ui.js" type="module"></script>
<script src="app.js" type="module"></script>
</head><body><pagefind-config></pagefind-config><script>const guideBase = new URL("./", location.href).pathname; const pagefindConfig = document.querySelector("pagefind-config"); pagefindConfig.setAttribute("bundle-path", guideBase + "pagefind/"); pagefindConfig.setAttribute("base-url", guideBase);</script><a class="skip" href="#main">Skip to content</a>
<header class="topbar">
<a class="brand" href="index.html">${markSvg}<span>Pliant</span> <span class="guide-label">FIELD GUIDE</span></a>
<div class="top-actions"><pagefind-modal-trigger id="search-open" placeholder="Search" shortcut="mod+k"></pagefind-modal-trigger><button id="theme" aria-label="Switch colour theme">◐ <span>Theme</span></button><button id="menu" aria-expanded="false" aria-controls="sidebar">Guides</button></div></header><div class="layout"><aside id="sidebar"><nav aria-label="All guides">${nav}</nav></aside><main id="main" tabindex="-1"><nav class="breadcrumbs" aria-label="Breadcrumb"><a href="index.html">Guide</a><span aria-hidden="true">/</span><span>${esc(page.group)}</span></nav><article data-pagefind-body><p class="eyebrow">${esc(page.group)}</p><h1>${esc(page.title)}</h1><p class="lead">${esc(page.description)}</p>${body}</article><nav class="pagination" aria-label="Previous and next guides">${adjacent(pages[i - 1], "← Previous")}${adjacent(pages[i + 1], "Next →")}</nav><footer>Pliant · Made by Brett James<br><a href="faq.html">Questions and limitations</a></footer></main><aside class="on-this-page"><nav aria-label="On this page"><p class="eyebrow">ON THIS PAGE</p>${toc}</nav></aside></div><pagefind-modal reset-on-close><pagefind-modal-header><pagefind-input placeholder="Search this guide…"></pagefind-input></pagefind-modal-header><pagefind-modal-body><pagefind-summary></pagefind-summary><pagefind-results show-sub-results></pagefind-results></pagefind-modal-body><pagefind-modal-footer><pagefind-keyboard-hints></pagefind-keyboard-hints></pagefind-modal-footer></pagefind-modal><noscript><p class="no-script">All guides work without JavaScript. Search, theme switching and the mobile menu need JavaScript; the full navigation is available above.</p></noscript></body></html>`;
  await writeFile(new URL(`${page.id}.html`, out), html);
  await writeFile(new URL(fileName, out), oembed);
}
for (const file of ["style.css", "app.js", "theme.js"])
  await copyFile(new URL(file, import.meta.url), new URL(file, out));
// A guide-only install can use the system font. The full editor ships its wordmark font offline.
const family = new URL("../node_modules/@fontsource-variable/space-grotesk/", import.meta.url);
const font = new URL("files/space-grotesk-latin-wght-normal.woff2", family);
if (existsSync(font)) {
  await copyFile(font, new URL("space-grotesk.woff2", out));
  await copyFile(new URL("LICENSE", family), new URL("space-grotesk-LICENSE.txt", out));
  await appendFile(new URL("style.css", out), `
@font-face {
  font-family: "Space Grotesk";
  src: url("space-grotesk.woff2") format("woff2");
  font-display: swap;
  font-weight: 300 700;
}
`);
}
await copyFile(new URL("../src/pliant-mark.js", import.meta.url), new URL("pliant-mark.js", out));
await copyFile(new URL("../public/icons/apple-touch-icon.png", import.meta.url), new URL("apple-touch-icon.png", out));
await copyFile(new URL("../public/favicon.svg", import.meta.url), new URL("favicon.svg", out));
await writeFile(
  new URL("routes.json", out),
  JSON.stringify(
    pages.map((p) => `${p.id}.html`),
    null,
    2,
  ),
);
console.log(`Built ${pages.length} static guide pages.`);

await cp(new URL("./screenshots/", import.meta.url), new URL("screenshots/", out), { recursive: true });
