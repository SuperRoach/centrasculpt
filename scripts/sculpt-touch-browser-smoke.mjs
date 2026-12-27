import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";
import { preview } from "vite";

// Run against the built editor. Each scenario owns a fresh browser profile,
// including its recovery database, guide progress and temporary .form downloads.
const host = "127.0.0.1";
const port = Number(process.env.SCULPT_TOUCH_PORT || 5323);
const origin = `http://${host}:${port}`;
const server = await preview({
  build: { outDir: process.argv[2] || "dist" },
  preview: { host, port, strictPort: true },
});
let browser;
const errors = [];
async function fresh(path = "/", phone = false, setup) {
  const page = await browser.newPage({
    viewport: phone ? { width: 390, height: 844 } : { width: 1366, height: 850 },
    hasTouch: phone,
    isMobile: phone,
    serviceWorkers: "block",
    reducedMotion: "reduce",
  });
  page.setDefaultTimeout(20000);
  page.on("pageerror", (error) => {
    console.error(error.message);
    errors.push(error.message);
  });
  if (setup) await setup(page);
  else await page.goto(origin + path);
  if (path === "/") await page.locator("#header-save:enabled").waitFor();
  return page;
}

async function download(page) {
  await page.locator("#project-menu-toggle").click();
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    page.locator('[data-project-menu="download-current"]').click(),
  ]);
  const bytes = await readFile(await file.path());
  const end = 16 + bytes.readUInt32LE(12);
  return { metadata: JSON.parse(bytes.toString("utf8", 16, end)), payload: bytes.subarray(end) };
}

async function reloadCheckpoint(page) {
  // A slow gesture sequence may save an intermediate revision. Recovery
  // intentionally waits 30 s between automatic writes before saving the Undo.
  await page.locator('#header-save[data-state="autosaved"]').waitFor({ timeout: 45000 });
  const options = page.locator("#recovery-selection option");
  const count = await options.count();
  assert(count >= 1 && count <= 3);
  await page.reload();
  await page.locator('#header-save[data-state="recovery"]').waitFor();
  await expect(options).toHaveCount(count);
  return count;
}

async function graphicsRecovery() {
  // A fresh tab gets two attempts before showing Try again. Hold WebGL
  // unavailable for both, then allow only the lighter renderer to start.
  const setup = async (page) => {
    await page.addInitScript(() => {
      const original = HTMLCanvasElement.prototype.getContext;
      window.graphicsAttempts = [];
      HTMLCanvasElement.prototype.getContext = function (type, ...args) {
        if (type === "webgl2" && !window.graphicsReady) {
          window.graphicsAttempts.push(args[0]?.antialias);
          if (window.graphicsAttempts.length < 4) return null;
          window.graphicsReady = true;
        }
        return original.call(this, type, ...args);
      };
    });
    await page.goto(origin);
    const retry = page.getByRole("button", { name: "Try again" });
    await retry.waitFor();
    assert.equal(await page.locator("#header-save").count(), 0);
    assert.deepEqual(await page.evaluate(() => window.graphicsAttempts), [true, false]);
    await retry.tap();
  };
  const page = await fresh("/", true, setup);
  assert.deepEqual(await page.evaluate(() => window.graphicsAttempts), [true, false, true, false]);
  await expect(page.locator("#radius-value")).toHaveText(/\d/);
  const canvas = page.locator("#viewport > canvas").first();
  const { x, y, width, height } = await canvas.boundingBox();
  const stroke = () => page.touchscreen.tap(Math.round(x + width / 2), Math.round(y + height / 2));
  await stroke();
  await expect(page.locator("#history-info")).toHaveText("1 undo · 0 redo");
  const before = await download(page);
  await canvas.evaluate((element) => {
    window.graphics = element.getContext("webgl2").getExtension("WEBGL_lose_context");
    window.graphics.loseContext();
  });
  await page.locator(".graphics-interrupted").waitFor();
  await expect(page.locator("#header-save")).toBeEnabled();
  const backup = await download(page);
  assert.deepEqual(backup.payload, before.payload, "Clay is still available for backup");
  await page.evaluate(() => window.graphics.restoreContext());
  await page.locator(".graphics-interrupted").waitFor({ state: "detached" });
  await stroke();
  await expect(page.locator("#history-info")).toHaveText("2 undo · 0 redo");
  console.log("Graphics retry recovered in the same tab. Edits and undo survived a context loss.");
  await page.close();
}

async function requestPhoneRecovery(page) {
  await page.locator("#enter-vr").tap();
  await page.locator("#phone-ar .ar-full-screen").tap();
  const dialog = page.locator("#entry-recovery-dialog");
  await expect(dialog).toBeVisible();
  return dialog;
}

async function continueFullScreen(page) {
  const resume = page.locator("#entry-recovery-enter");
  await expect(resume).toHaveText("Full screen");
  await expect(page.locator("#xr-screen.plain-view")).toHaveCount(0);
  await resume.tap();
  await page.locator("#xr-screen.plain-view").waitFor();
  await expect(page.locator("#entry-recovery-dialog")).toBeHidden();
  await page.locator('#xr-screen [data-action="exit"]').tap();
  await page.waitForFunction(
    () => !document.fullscreenElement && !document.querySelector("#app").inert,
  );
}

async function touchEditor() {
  const page = await fresh("/", true);
  const canvas = page.locator("#viewport > canvas").first();
  const history = page.locator("#history-info");
  const tips = page.locator(".first-strokes");
  const { x, y, width, height } = await canvas.boundingBox();
  const cx = Math.round(x + width / 2);
  const cy = Math.round(y + height / 2);
  const client = await page.context().newCDPSession(page);
  const gesture = (type, ...points) =>
    client.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: points.map(([dx, dy], id) => ({ x: cx + dx, y: cy + dy, id })),
    });
  await expect(tips).toContainText("Make two eyes");
  await page.touchscreen.tap(cx - 38, cy - 15);
  await expect(history).toHaveText("1 undo · 0 redo");
  await expect(tips).toContainText("One eye down");
  await page.touchscreen.tap(cx + 38, cy - 15);
  await expect(history).toHaveText("2 undo · 0 redo");
  await expect(tips).toContainText("Choose Subtract");
  const initial = await download(page);
  const before = initial.metadata.settings.camera;

  // Orbit away from the surface, then pan and pinch starting on the clay.
  await gesture("touchStart", [-170, 0]);
  await gesture("touchMove", [-144, 15]);
  await gesture("touchEnd");
  const rotated = (await download(page)).metadata.settings.camera;
  assert.notDeepEqual(rotated.position, before.position, "Background drag should orbit");
  await gesture("touchStart", [-36, 0]);
  await gesture("touchStart", [-36, 0], [36, 0]);
  await gesture("touchMove", [-55, 30], [55, 30]);
  await gesture("touchEnd");
  const moved = await download(page);
  const after = moved.metadata.settings.camera;
  const distance = ({ position, target }) => Math.hypot(...position.map((n, i) => n - target[i]));
  assert(distance(after) < distance(rotated) * 0.9, "Spread should zoom in");
  assert.notDeepEqual(after.target, rotated.target, "Two fingers should pan");
  assert(initial.payload.equals(moved.payload), "Navigation left stray marks");
  await expect(history).toHaveText("2 undo · 0 redo");
  await gesture("touchStart", [-25, 0], [25, 0]);
  await gesture("touchEnd");
  await expect(history).toHaveText("1 undo · 1 redo");
  console.log(
    "Phone editor passed two eyes, orbit, pinch, pan, stroke rollback and two-finger Undo.",
  );

  const draft = await download(page);
  const draftCount = await reloadCheckpoint(page);
  const draftId = await page.locator("#recovery-selection").inputValue();
  const dialog = await requestPhoneRecovery(page);
  await dialog.locator('[value="keep"]').tap();
  await continueFullScreen(page);
  await canvas.tap();
  await expect(history).toHaveText("1 undo · 0 redo");
  await page.locator('#header-save[data-state="autosaved"]').waitFor();
  const options = page.locator("#recovery-selection option");
  await expect(options).toHaveCount(draftCount + 1);
  await expect(options.filter({ hasText: "Kept" })).toHaveCount(draftCount);
  console.log("Phone recovery kept the draft, resumed the chosen view and autosaved new edits.");

  // Start with unsaved work different from both the latest checkpoint and the
  // kept draft. Cancel must leave it editable, and Restore is its own consent.
  await page.reload();
  const save = page.locator("#header-save");
  await expect(save).toHaveAttribute("data-state", "recovery", { timeout: 20000 });
  await page.touchscreen.tap(cx + 38, cy - 15);
  await expect(history).toHaveText("1 undo · 0 redo");
  const current = await download(page);
  assert(!current.payload.equals(draft.payload));
  await requestPhoneRecovery(page);
  await dialog.getByRole("button", { name: "Cancel" }).tap();
  await expect(dialog).toBeHidden();
  await expect(save).toHaveAttribute("data-state", "recovery");
  await expect(options).toHaveCount(draftCount + 1);
  await expect(history).toHaveText("1 undo · 0 redo");
  assert((await download(page)).payload.equals(current.payload), "Cancel changed the sculpture");

  const prompts = [];
  page.on("dialog", async (prompt) => {
    prompts.push(prompt.message());
    await prompt.dismiss();
  });
  await requestPhoneRecovery(page);
  await dialog.getByRole("combobox").selectOption(draftId);
  await dialog.getByRole("button", { name: "Restore" }).tap();
  await expect(dialog.locator("#entry-recovery-status")).toContainText("Saved sculpture restored", {
    timeout: 20000,
  });
  assert.deepEqual(prompts, [], "Restore asked twice before replacing unsaved work");
  await expect(page.locator("dialog:modal")).toHaveCount(1);
  await expect(history).toHaveText("0 undo · 0 redo");
  await expect(save).toHaveAttribute("data-state", "autosaved");
  await continueFullScreen(page);
  assert((await download(page)).payload.equals(draft.payload), "Restored the wrong sculpture");
  console.log(
    "Phone recovery cancelled safely, restored the chosen draft and resumed full screen.",
  );
  await page.close();
}

async function restoreAndDiscard() {
  const page = await fresh();
  await page.locator("#viewport > canvas").first().click();
  assert.equal(await reloadCheckpoint(page), 1);
  await page.locator("#restore-recovery").click();
  await page.locator("#confirm-recovery").click();
  await expect(page.locator("#project-message")).toContainText("Recovery restored");
  await expect(page.locator("#header-save")).toHaveAttribute("data-state", "autosaved");
  await page.locator("#recovery-available summary").click();
  await page.locator("#discard-recovery").click();
  await page.locator("#confirm-recovery").click();
  await expect(page.locator("#recovery-selection option")).toHaveCount(0);
  await expect(page.locator("#header-save")).toHaveAttribute("data-state", "unsaved");
  await expect(page.locator("#header-save-status")).toHaveText("Unsaved changes");
  console.log("Restored and discarded the only checkpoint. Save status is unsaved.");
  await page.close();
}

async function sculptPip() {
  const page = await fresh("/about/");
  const start = page.getByRole("link", { name: "Sculpt Pip" });
  await expect(start).toHaveAttribute("href", "/?action=pip");
  await start.click();
  await expect(page.locator(".first-strokes")).toContainText("Wonky horn", { timeout: 20000 });
  assert.equal(new URL(page.url()).search, "");
  const { metadata } = await download(page);
  const active = metadata.layers.find((layer) => layer.id === metadata.activeLayerId);
  assert.equal(active?.name, "Wonky horn");
  assert(!active.locked && active.visible);
  console.log("About opened an editable Pip with the Wonky horn selected.");
  await page.close();
}

try {
  browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
  await graphicsRecovery();
  await touchEditor();
  await restoreAndDiscard();
  await sculptPip();
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  await server.close();
}
