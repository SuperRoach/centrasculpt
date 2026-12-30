// Run node read-the-docs-pls/capture-palette.mjs with the editor's Playwright Chromium.
// These are diagrams rendered by the app's canvases. No headset or saved project is involved.
import { chromium } from "@playwright/test";
import { build } from "esbuild";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const assets = new URL("palette/", import.meta.url);
const bundle = await build({
  stdin: {
    resolveDir: fileURLToPath(new URL("../", import.meta.url)),
    contents: `
      export { Group, Matrix4, Quaternion, Vector3 } from "three";
      export { ReferenceView } from "./src/reference-view";
      export { XRPractice } from "./src/xr-practice";
      export { MENU_SIZE, WHEEL, XRMenuModel } from "./src/xr-menu-model";
      export { XRMenuView } from "./src/xr-menu-view";
      export { XRToolBadge, toolBadge } from "./src/xr-tool-badge";`,
  },
  bundle: true, write: false, format: "iife", globalName: "Pliant",
  define: { "import.meta.url": "location.href", "import.meta.env.BASE_URL": '"/"', "import.meta.env.DEV": "false" },
});

const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE });
try {
  const page = await browser.newPage({ reducedMotion: "reduce" });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const images = await page.evaluate(() => {
    const { XRPractice, ReferenceView, XRMenuModel, XRMenuView, XRToolBadge, toolBadge,
      Group, Matrix4, Quaternion, Vector3, MENU_SIZE, WHEEL } = window.Pliant;
    const project = new XRPractice();
    const { tools } = project;
    tools.assignAlternate("smooth");
    tools.path.straightLine = true; // Show Snap at full contrast.
    const references = new ReferenceView(() => [], new Group(), new Group());
    const menu = new XRMenuModel(tools, { references });
    const view = new XRMenuView(menu);
    const scale = 2;
    const { canvas } = view;
    canvas.width = canvas.height = MENU_SIZE * scale;
    canvas.getContext("2d").scale(scale, scale);
    view.place(new Vector3(), new Quaternion());
    view.update("tool-wheel", undefined, undefined, 0, true);
    const { buttons } = menu.content();
    if (!buttons.some(b => b.id === "tool:clay" && b.selected) ||
        !buttons.some(b => b.id === "tool:smooth" && b.alternate) || menu.hover)
      throw new Error("Expected Clay selected and Smooth assigned");
    const images = {};
    function crop(name, x, y, size) {
      const tile = document.createElement("canvas");
      tile.width = tile.height = size * scale;
      tile.getContext("2d").drawImage(canvas, -x * scale, -y * scale);
      images[name] = tile.toDataURL();
    }
    const radius = WHEEL.outer + 2;
    crop("ring", WHEEL.x - radius, WHEEL.y - radius, 2 * radius);
    for (const { glyph, rect } of buttons) {
      if (glyph) crop(glyph, rect.x - 4, rect.y - 4, rect.width + 8);
    }

    const badge = new XRToolBadge();
    project.group.add(badge.group);
    const hand = { role: "tool", handedness: "right", tracked: true, gripTracked: true };
    function captureBadge(name, icon, symbol, alternate) {
      const state = toolBadge(tools);
      if (state.icon !== icon || state.symbol !== symbol || state.alternate !== alternate)
        throw new Error("Unexpected badge state for " + name);
      badge.update(tools, hand, new Matrix4().makeTranslation(0.2, 0, -0.4), new Vector3(), 1.25);
      images[name] = badge.group.children[0].material.map.image.toDataURL();
    }
    captureBadge("badge-add", "clay", "+", false);
    tools.toggleBrushMode();
    captureBadge("badge-subtract", "clay", "−", false);
    tools.beginAlternate();
    captureBadge("badge-smooth", "smooth", "", true);
    return images;
  });

  const names = "ring mask paint snap layers references options world build project resize pin badge-add badge-subtract badge-smooth".split(" ");
  assert.deepEqual(Object.keys(images).sort(), names.sort());
  await mkdir(assets, { recursive: true });
  for (const [name, url] of Object.entries(images)) {
    const png = Buffer.from(url.split(",")[1], "base64");
    const size = png.readUInt32BE(16);
    assert.equal(size, png.readUInt32BE(20), name);
    assert(size >= 100, name);
    await writeFile(new URL(name + ".png", assets), png);
    console.log(name, size);
  }
} finally {
  await browser.close();
}
