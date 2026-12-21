import { readFile } from "node:fs/promises";

export async function font(name) {
  const file = import.meta.resolve(
    `@fontsource-variable/${name}/files/${name}-latin-wght-normal.woff2`,
  );
  return (await readFile(new URL(file))).toString("base64");
}

export async function buildGuide() {
  // Give reviewers a portable copy with the actual motion, downloads and fonts.
  // Inline only this local guide's known dependencies. No network or server required.
  let css = await readFile("src/pliant.css", "utf8");
  for (const name of ["space-grotesk", "dm-sans"]) {
    const license = await readFile(`public/${name}-LICENSE.txt`, "utf8");
    css =
      `/* ${license} */\n` +
      css.replace(
        `@fontsource-variable/${name}/files/${name}-latin-wght-normal.woff2`,
        `data:font/woff2;base64,${await font(name)}`,
      );
  }
  const source = await readFile("src/pliant-mark.js", "utf8");
  let guide = (await readFile("docs/brand.html.in", "utf8"))
    .replace("/* PLIANT_CSS */", () => css)
    .replace("/* PLIANT_MARK */", () => source);
  const artwork = new Set(
    Array.from(guide.matchAll(/"(\/(?:icons\/)?[\w-]+\.(?:svg|png))"/g), (match) => match[1]),
  );
  for (const path of artwork) {
    const data = await readFile(`public${path}`);
    const mime = path.endsWith(".svg") ? "image/svg+xml" : "image/png";
    guide = guide.replaceAll(`"${path}"`, `"data:${mime};base64,${data.toString("base64")}"`);
  }
  return guide;
}
