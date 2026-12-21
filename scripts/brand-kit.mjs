import { mkdir, readFile, writeFile } from "node:fs/promises";
import { strToU8, zipSync } from "fflate";

const readme = `Pliant
3D sculpting in your browser and VR

Open Pliant Brand Guide.html in a browser. The guide works offline. Try the large symbol with your pointer, switch on Loading or try a dark background.

Use pliant-logo.png on a light background and pliant-logo-light.png on a dark one. Both have a transparent background. The two symbol-only versions are in icons/pliant-mark.svg and icons/pliant-mark-light.svg. The 1200 × 630 social preview is pliant-share.png.

For a web page, serve the motion folder alongside your HTML. The example keeps the logo decorative and uses the name for the link.

<link rel="stylesheet" href="motion/pliant.css">
<a class="brand" href="/" style="display:inline-flex;align-items:center;gap:8px;color:#233c3a;text-decoration:none;font:700 26px/1 Space Grotesk,sans-serif;letter-spacing:-.055em">Pliant</a>
<script type="module">
  import { markSvg, bindMark } from "./motion/pliant-mark.js";
  const brand = document.querySelector(".brand");
  brand.insertAdjacentHTML("afterbegin", markSvg);
  bindMark(brand.querySelector("svg"));
</script>

Set data-busy="true" on the link while loading. Clear it when the task finishes and provide a text status alongside the mark. The symbol stays still under reduced motion.

The Space Grotesk and DM Sans font licences are included in this folder.
`;

export async function writeBrandKit(guide) {
  const files = { "Pliant Brand Guide.html": strToU8(guide) };
  for (const path of [
    "favicon.svg",
    "icons/apple-touch-icon.png",
    "icons/form-256.png",
    "icons/form.svg",
    "icons/pliant-192.png",
    "icons/pliant-512.png",
    "icons/pliant-mark-light.svg",
    "icons/pliant-mark.svg",
    "icons/pliant-maskable.png",
    "icons/pliant.svg",
    "pliant-logo-light.png",
    "pliant-logo.png",
    "pliant-share.png",
    "dm-sans-LICENSE.txt",
    "space-grotesk-LICENSE.txt",
  ]) {
    files[path] = await readFile(`public/${path}`);
  }
  for (const path of ["pliant-mark.js", "pliant.css"]) {
    files[`motion/${path}`] = await readFile(`src/${path}`);
  }
  // Match the relative URLs in pliant.css so the motion example needs no bundler.
  for (const name of ["space-grotesk", "dm-sans"]) {
    const path = `@fontsource-variable/${name}/files/${name}-latin-wght-normal.woff2`;
    files[`motion/${path}`] = await readFile(new URL(import.meta.resolve(path)));
  }
  files["Read me.txt"] = strToU8(readme);
  await mkdir("work", { recursive: true });
  // A constant local ZIP timestamp keeps identical inputs reproducible.
  const archive = zipSync(files, { mtime: new Date(1980, 0, 1) });
  await writeFile("work/Pliant Brand Kit.zip", archive);
}
