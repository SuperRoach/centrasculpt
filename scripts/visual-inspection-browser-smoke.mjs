// Run after npm run build. Uses a disposable Chromium profile, never a user's project.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { chromium } from "@playwright/test";

const fixture = "work/phase-15/semantics/USB-housing.form";
if (!existsSync(fixture)) await import("./example-semantics.mjs");
const port = process.env.CENTRA_INSPECTION_SMOKE_PORT ?? "5275";
const url = `http://127.0.0.1:${port}`;
const server = spawn(
  process.execPath,
  [
    "node_modules/vite/bin/vite.js",
    "preview",
    "--host",
    "127.0.0.1",
    "--port",
    port,
    "--strictPort",
  ],
  { stdio: "inherit" },
);
let browser;
const errors = [];
async function capture(page, name) {
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  await page.screenshot({ path: `work/phase-15/visual/${name}.png` });
}
// Verify a rendered overlay as well as the DOM readout. Read a screenshot
// since the renderer is free to discard its drawing buffer after presentation.
async function tealPixels(page) {
  const data = await page.locator("#viewport > canvas").first().screenshot();
  return page.evaluate(async (base64) => {
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d");
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, image.width, image.height);
    let count = 0;
    for (let i = 0; i < data.length; i += 4)
      if (data[i] < 90 && data[i + 1] > 160 && data[i + 2] > 140) count++;
    return count;
  }, data.toString("base64"));
}
async function workspace() {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1024 } });
  page.on("pageerror", (e) => errors.push(e.message));
  const modules = [];
  page.on("request", (r) => {
    const path = new URL(r.url()).pathname;
    if (/\/assets\/(visual-inspection|inspection-(ui|overlay|samples))-[^/]+\.js$/.test(path))
      modules.push(path);
  });
  await page.goto(url);
  await page.locator('#sculpt-layout[aria-pressed="true"]').waitFor();
  await page.locator("#add.active").waitFor();
  const panel = page.locator("#visual-inspection");
  const status = panel.getByRole("status");
  const open = async () => {
    if (await page.locator("#sidebar-tools").isHidden())
      await page.locator("#build-layout").click();
    const assembly = page.locator(
      "#sidebar-tools > .assembly-panel:not(.enclosure-panel) > summary",
    );
    if (await panel.isHidden()) await assembly.click();
    await panel.locator(":scope > summary").click();
    await status.waitFor();
  };
  const scan = async (mode, pattern) => {
    await panel.locator('[name="mode"]').selectOption(mode);
    await panel.getByRole("button", { name: "Run inspection" }).click();
    await status.filter({ hasText: pattern }).waitFor({ timeout: 120000 });
  };
  return { page, modules, panel, open, scan, status, history: page.locator("#history-info") };
}

async function sculpt() {
  const { page, modules, panel, open, scan, status, history } = await workspace();
  await page.locator("#subtract").click();
  await page.locator("#radius").press("ArrowRight");
  const radius = await page.locator("#radius").inputValue();
  // The Layers sidebar can have a different width in Sculpt and Build.
  const centre = async () => {
    const box = await page.locator("#viewport > canvas").first().boundingBox();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  async function stroke() {
    assert.equal(await page.locator("#sculpt-layout").getAttribute("aria-pressed"), "true");
    assert.equal(await page.locator("#subtract").getAttribute("aria-pressed"), "true");
    assert.equal(await page.locator("#radius").inputValue(), radius);
    const { x, y } = await centre();
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 24, y + 8, { steps: 3 });
    await page.mouse.up();
    await history.filter({ hasText: "1 undo · 0 redo" }).waitFor({ state: "attached" });
    await page.locator("#undo").click();
    await history.filter({ hasText: "0 undo · 1 redo" }).waitFor({ state: "attached" });
  }
  await stroke();
  await page.locator("#build-layout").click();
  assert.deepEqual(modules, []);
  const initial = await tealPixels(page);
  await open();
  const { x, y } = await centre();
  assert(!modules.some((m) => m.includes("inspection-samples")));
  await page.mouse.click(x, y);
  await status.filter({ hasText: /Wall .* mm · resolution/ }).waitFor();
  assert(!modules.some((m) => m.includes("inspection-samples")));
  await scan("thickness", /samples · min/);
  await capture(page, "thickness");
  assert((await tealPixels(page)) > initial + 100, "The thickness map should appear on the clay.");
  assert(modules.some((m) => m.includes("inspection-samples")));
  await page.mouse.click(x, y);
  await status.filter({ hasText: / at \(/ }).waitFor();
  await page.keyboard.press("Escape");
  await status.waitFor({ state: "detached" });
  assert((await tealPixels(page)) <= initial + 50, "Closing inspection should clear the map.");
  assert.equal(await history.textContent(), "0 undo · 1 redo");
  await page.locator("#sculpt-layout").click();
  await stroke();
  await open();
  await panel.locator('[name="mode"]').selectOption("thickness");
  await panel.getByRole("button", { name: "Run inspection" }).click();
  await page.locator("#close-inspection").click();
  await status.waitFor({ state: "detached" });
  await page.locator("#sculpt-layout").click();
  await stroke();
  // Leaving Build directly also releases the ray and its transient controls.
  await open();
  await page.locator("#sculpt-layout").click();
  await status.waitFor({ state: "detached" });
  await page.locator("#close-inspection").waitFor({ state: "detached" });
  await stroke();
  await page.context().close();
  console.log(
    "PASS: sculpt by default, lazy loading, canvas probe, thickness map and sample pick, close, same brush and Undo.",
  );
}

async function enclosure() {
  const { page, open, scan, status, panel, history } = await workspace();
  await page.locator("#project-file").setInputFiles(fixture);
  await page.locator('[data-library-action="library:open"]').click();
  await page
    .locator("#project-message")
    .filter({ hasText: /^Opened / })
    .waitFor({ timeout: 190000 });
  async function snapshot() {
    await page.getByRole("button", { name: "Pliant Sculpt project menu" }).click();
    const event = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download .form", exact: true }).click();
    return readFile(await (await event).path());
  }
  const before = await snapshot();
  const undo = await history.textContent();
  const action = (name) => panel.getByRole("button", { name, exact: true });
  const field = (name) => panel.locator(`[name="${name}"]`);
  await open();
  await field("id").selectOption({ label: "USB housing Base" });
  await scan("clearance", /samples · min/);
  assert.match(await field("otherId").locator("option:checked").textContent(), /USB housing Lid/);
  await scan("section", /samples · Y =/);
  await capture(page, "section");
  await field("axis").selectOption("z");
  await field("position").fill("65");
  assert.doesNotMatch(await status.textContent(), /samples · Y =/);
  await action("Run inspection").click();
  await status.filter({ hasText: /samples · Z =/ }).waitFor();
  await field("mode").selectOption("issues");
  await field("screw").fill("1.8");
  await action("Run inspection").click();
  await field("issue").waitFor({ timeout: 120000 });
  const bore = await field("issue")
    .locator("option")
    .filter({ hasText: "undersized bore" })
    .first()
    .getAttribute("value");
  assert(bore);
  await field("issue").selectOption(bore);
  await action("Preview correction").click();
  await action("Apply correction").waitFor({ timeout: 120000 });
  assert.match(await status.textContent(), /Preview .*Gold → cyan/);
  await capture(page, "preview");
  assert.equal(await history.textContent(), undo);
  await action("Dismiss preview").click();
  assert(await action("Apply correction").isHidden());
  await page.locator("#close-inspection").click();
  assert.deepEqual(await snapshot(), before);
  await open();
  await field("id").selectOption({ label: "USB housing Base" });
  await field("mode").selectOption("issues");
  await field("screw").fill("1.8");
  await action("Run inspection").click();
  await field("issue").waitFor({ timeout: 120000 });
  await field("issue").selectOption(bore);
  await action("Preview correction").click();
  await action("Apply correction").click({ timeout: 120000 });
  await action("Undo correction").waitFor({ timeout: 120000 });
  assert.match(await history.textContent(), /1 undo · 0 redo/);
  await action("Undo correction").click();
  await status.filter({ hasText: /Correction undone/ }).waitFor();
  assert.match(await history.textContent(), /0 undo · 1 redo/);
  await page.locator("#close-inspection").click();
  assert.deepEqual(await snapshot(), before);
  console.log(
    "PASS: Pi 4 / USB clearance, sections, issue selection, preview, dismissal, approval, Undo and byte-identical native project.",
  );
}

try {
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(url)).ok) break;
    } catch (error) {
      if (i === 59) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
    args: ["--enable-unsafe-swiftshader"],
  });
  await sculpt();
  await enclosure();
  assert.deepEqual(errors, []);
} catch (error) {
  for (const page of browser?.contexts().flatMap((context) => context.pages()) ?? []) {
    console.error(
      errors,
      await page
        .locator("#visual-inspection")
        .textContent({ timeout: 2000 })
        .catch(() => ""),
    );
    await page.screenshot({ path: "work/visual-inspection-failure.png" });
  }
  throw error;
} finally {
  await browser?.close();
  server.kill();
}
