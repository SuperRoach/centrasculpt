import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "@playwright/test";
import { preview } from "vite";

// A textured worktop viewed by a phone without WebXR. Blank frames exercise
// searching and loss without granting access to a real camera.
function installCamera() {
  Object.defineProperty(navigator, "xr", { configurable: true, value: undefined });
  window.DeviceOrientationEvent = class extends Event {
    static async requestPermission() {
      return "granted";
    }
    constructor(type, values) {
      super(type);
      Object.assign(this, values);
    }
  };
  const fixture = { calls: [], shift: null };
  window.cameraFixture = fixture;
  navigator.mediaDevices.getUserMedia = async (constraints) => {
    fixture.calls.push(constraints);
    const surface = document.createElement("canvas");
    surface.width = 454;
    surface.height = 844;
    const paint = surface.getContext("2d");
    paint.fillStyle = "#e6dbc4";
    paint.fillRect(0, 0, surface.width, surface.height);
    let seed = 17;
    function random() {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    }
    const tones = ["#282522", "#827564", "#fffcfa", "#993f24", "#364641", "#bda180"];
    // Irregular chips give each patch distinct corners even when downsampled.
    for (let i = 0; i < 1450; i++) {
      const x = random() * surface.width;
      const y = random() * surface.height;
      const size = 4 + random() * 13;
      const sides = 3 + Math.floor(random() * 4);
      const angle = random() * Math.PI;
      paint.fillStyle = tones[Math.floor(random() * tones.length)];
      paint.beginPath();
      for (let j = 0; j < sides; j++) {
        const a = angle + (j * 2 * Math.PI) / sides;
        const radius = size * (0.5 + 0.5 * random());
        paint.lineTo(x + radius * Math.cos(a), y + radius * Math.sin(a));
      }
      paint.fill();
    }
    const canvas = document.createElement("canvas");
    canvas.width = 390;
    canvas.height = 844;
    const context = canvas.getContext("2d");
    const stream = canvas.captureStream(24);
    fixture.stream = stream;
    function draw() {
      if (!stream.active) return;
      if (fixture.shift === null) {
        context.fillStyle = "#aaa";
        context.fillRect(0, 0, canvas.width, canvas.height);
      } else context.drawImage(surface, fixture.shift - 64, 0);
      if (fixture.card) context.drawImage(fixture.card, 118, 302, 240, 271);
      if (fixture.cover) {
        // A solid foreground object with its rounded end over the central clay.
        context.fillStyle = "#0069de";
        context.beginPath();
        context.roundRect(-50, 395, 280, 54, 27);
        context.fill();
      }
      requestAnimationFrame(draw);
    }
    draw();
    return stream;
  };
}

// Read the transparent Three.js layer in the render frame, before Chromium
// clears its drawing buffer. Video and the settings panel are separate DOM layers.
async function clayCentre(page, min = 0, max = 390, tracking = "tracked") {
  const result = await page.waitForFunction(
    ([left, right, state]) => {
      if (document.querySelector("#xr-screen").dataset.cameraTrack !== state) return false;
      const canvas = document.querySelector("#xr-screen > canvas");
      const gl = canvas.getContext("webgl2");
      if (gl.getParameter(gl.FRAMEBUFFER_BINDING)) return false;
      const width = gl.drawingBufferWidth;
      const height = gl.drawingBufferHeight;
      const pixels = new Uint8Array(width * height * 4);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      let mass = 0;
      let sum = 0;
      for (let i = 0; i < width * height; i++) {
        const alpha = pixels[4 * i + 3];
        mass += alpha;
        sum += alpha * ((i % width) + 0.5);
      }
      if (mass < 255 * 80 || mass > 255 * width * height * 0.9) return false;
      const x = (sum * canvas.clientWidth) / (mass * width);
      window.cameraFixture.centre = x;
      return x >= left && x <= right && x;
    },
    [min, max, tracking],
    { polling: "raf" },
  );
  const centre = await result.jsonValue();
  await result.dispose();
  return centre;
}

const host = "127.0.0.1";
const port = 5397;
const origin = `http://${host}:${port}`;
const server = await preview({
  build: { outDir: process.argv[2] || "dist" },
  preview: { host, port, strictPort: true },
});
let browser;
let page;
const errors = [];
const assets = [];
let offlineModel = false;
try {
  browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
  page = await browser.newPage({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 844 },
    serviceWorkers: "block",
  });
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.context().route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin && url.protocol !== "data:") {
      errors.push(`Blocked external request to ${url.origin}`);
      return route.abort();
    }
    if (url.pathname.includes("camera-ai/")) assets.push(url.pathname);
    if (offlineModel && url.pathname.endsWith(".tflite")) return route.abort();
    return route.continue();
  });
  await page.addInitScript(installCamera);
  await page.goto(origin);
  const screen = page.locator("#xr-screen");
  const settings = screen.locator('[data-action="settings"]');
  const panel = screen.locator("#xr-settings");
  const tracking = panel.locator('[data-camera="tracking"]');
  const occlusion = panel.locator('[data-camera="occlusion"]');
  const trackState = (state) => page.locator(`#xr-screen[data-camera-track="${state}"]`).waitFor();
  const shift = (x) =>
    page.evaluate((value) => {
      window.cameraFixture.shift = value;
    }, x);
  async function toggle(button, enabled) {
    assert.equal(await button.getAttribute("aria-pressed"), String(!enabled));
    await button.tap();
    assert.equal(await settings.getAttribute("aria-expanded"), "true");
    assert.ok(await panel.isVisible());
    assert.equal(await button.getAttribute("aria-pressed"), String(enabled));
  }

  await page.locator("#header-save:enabled").waitFor();
  await page.getByRole("button", { name: "AR options" }).tap();
  const dialog = page.locator("#phone-ar");
  await dialog.waitFor();
  assert.equal(await page.evaluate(() => window.cameraFixture.calls.length), 0);
  await dialog.getByRole("button", { name: "Use camera" }).tap();
  await screen.waitFor();
  await page.waitForFunction(() => document.querySelector("#xr-screen > video")?.readyState >= 2);
  const request = await page.evaluate(() => window.cameraFixture.calls[0]);
  assert.equal(request.audio, false);
  assert.equal(request.video.facingMode.ideal, "environment");

  // A blank stream still shows the model immediately. A tap won't move it
  // until the user explicitly chooses placement in Settings.
  const hint = screen.getByText("Tap to position · Tracking off");
  assert.ok(await hint.isHidden());
  await clayCentre(page, 189, 201, "off");
  await page.touchscreen.tap(246, 422);
  await clayCentre(page, 189, 201, "off");
  await settings.tap();
  await panel.getByRole("button", { name: "Place model" }).tap();
  await hint.waitFor();
  await page.touchscreen.tap(246, 422);
  await hint.waitFor({ state: "hidden" });
  await clayCentre(page, 228, 264, "off");
  await settings.tap();
  await panel.getByRole("button", { name: "Place model" }).tap();
  await hint.waitFor();
  await page.touchscreen.tap(144, 422);
  await clayCentre(page, 126, 162, "off");
  await settings.tap();
  await panel.getByRole("button", { name: "Recenter" }).tap();
  await clayCentre(page, 189, 201, "off");
  assert.deepEqual(assets, []);
  await settings.tap();
  await trackState("off");
  assert.equal(await screen.getAttribute("data-camera-mask"), "off");
  assert.equal(await occlusion.getAttribute("aria-pressed"), "false");
  await toggle(tracking, true);
  await trackState("searching");
  await shift(0);
  await trackState("tracked");
  const start = await clayCentre(page);
  // Advance only after a visible response. Software rendering may skip frames.
  for (let x = 8; x <= 48; x += 8) {
    await shift(x);
    await clayCentre(page, start + x * 0.65);
  }
  await shift(null);
  await trackState("lost");
  await shift(48);
  await trackState("tracked");
  const recovered = await clayCentre(page, start + 30);
  await panel.getByRole("button", { name: "Recenter" }).tap();
  await clayCentre(page, start - 6, start + 6);
  if (await panel.isHidden()) await settings.tap();
  assert.equal(await tracking.getAttribute("aria-pressed"), "true");

  assert.deepEqual(assets, [], "Segmentation must load only on request");
  await toggle(occlusion, true);
  await page.waitForFunction(
    () => ["active", "error"].includes(document.querySelector("#xr-screen").dataset.cameraMask),
    undefined,
    { timeout: 60000 },
  );
  assert.equal(await screen.getAttribute("data-camera-mask"), "active");
  assert.ok(
    assets.some((path) => path.endsWith(".tflite")),
    "Expected a local segmentation model",
  );
  await page.screenshot({ path: "work/camera-settings.png", animations: "disabled" });
  await settings.tap();
  const checkMask = async (covered) =>
    page.waitForFunction((wantCover) => {
      const canvas = document.querySelector("#xr-screen > canvas");
      const gl = canvas.getContext("webgl2");
      const pixel = new Uint8Array(4);
      const alpha = (x, y) => {
        gl.readPixels(
          Math.floor((x * gl.drawingBufferWidth) / 390),
          Math.floor(((844 - y) * gl.drawingBufferHeight) / 844),
          1,
          1,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          pixel,
        );
        return pixel[3];
      };
      return (
        alpha(195, 370) > 230 &&
        alpha(120, 360) > 230 &&
        (wantCover ? alpha(195, 422) < 20 : alpha(195, 422) > 230)
      );
    }, covered);
  await checkMask(false);
  await page.evaluate(() => {
    window.cameraFixture.cover = true;
  });
  await checkMask(true);
  await trackState("tracked");
  await page.screenshot({ path: "work/camera-occlusion.png", animations: "disabled" });
  await page.touchscreen.tap(195, 422);
  const status = screen.locator(":scope > output");
  assert.doesNotMatch(await status.textContent(), /Selected/, "Covered clay was selected");
  await page.touchscreen.tap(195, 370);
  assert.match(await status.textContent(), /Selected/, "Visible clay was not selectable");
  await screen.locator('[data-action="tools"]').tap();
  await screen.getByRole("button", { name: "Add", exact: true }).tap();
  await page.touchscreen.tap(195, 422);
  await screen.getByRole("button", { name: "Undo", exact: true }).tap();
  assert.equal(await status.textContent(), "Nothing to undo", "A hidden surface accepted a stroke");
  await page.evaluate(() => {
    window.cameraFixture.cover = false;
  });
  await checkMask(false);
  // A brush held through tracking loss must roll back, never bridge the gap.
  const client = await page.context().newCDPSession(page);
  await client.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: 195, y: 422 }],
  });
  await shift(null);
  await trackState("lost");
  await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await shift(48);
  await trackState("tracked");
  await screen.getByRole("button", { name: "Undo", exact: true }).tap();
  assert.equal(
    await status.textContent(),
    "Nothing to undo",
    "Tracking loss left an accidental stroke",
  );
  await settings.tap();
  await toggle(occlusion, false);
  assert.equal(await screen.getAttribute("data-camera-mask"), "off");
  const control = (name) => panel.locator(`[data-camera="${name}"]`);
  const section = (name) => panel.locator("summary").filter({ hasText: name }).tap();
  // Save a placement, then move it and recover it from the original view.
  await section("Tracking & placement");
  await control("save").tap();
  assert.ok(await control("restore").isEnabled());
  await control("place").tap();
  await page.touchscreen.tap(253, 422);
  await clayCentre(page, 234, 265);
  await settings.tap();
  await control("restore").tap();
  await clayCentre(page, start - 7, start + 7);
  await settings.tap();
  await control("forget").tap();
  assert.ok(await control("restore").isDisabled());
  await toggle(control("gyro"), true);
  await page.evaluate(() =>
    window.dispatchEvent(
      new DeviceOrientationEvent("deviceorientation", { alpha: 4, beta: 55, gamma: 0 }),
    ),
  );
  assert.equal(await control("gyro").locator("small").textContent(), "On");
  await toggle(control("gyro"), false);
  const downloading = page.waitForEvent("download");
  await control("download").tap();
  const card = await downloading;
  assert.equal(card.suggestedFilename(), "Pliant-80mm.svg");
  const svg = await readFile(await card.path(), "utf8");
  assert.match(svg, /width="100mm"/);
  await toggle(control("marker"), true);
  await trackState("searching");
  await page.evaluate(async (svg) => {
    const picture = new Image();
    picture.src = "data:image/svg+xml," + encodeURIComponent(svg);
    await picture.decode();
    window.cameraFixture.card = picture;
  }, svg);
  await trackState("tracked");
  await clayCentre(page, 220, 250);
  await toggle(control("size"), true);
  await panel.getByRole("button", { name: "Recenter" }).tap();
  await clayCentre(page, 220, 250);
  await settings.tap();
  await toggle(control("marker"), false);
  await page.evaluate(() => {
    window.cameraFixture.card = null;
  });
  await panel.getByRole("button", { name: "Recenter" }).tap();
  await clayCentre(page, start - 7, start + 7);
  await settings.tap();
  await section("Light & depth");
  for (const name of ["light", "shadow", "depth"]) await toggle(control(name), true);
  await page.locator('#xr-screen[data-camera-depth="active"]').waitFor();
  await page.screenshot({ path: "work/camera-light.png", animations: "disabled" });
  await control("freeze").tap();
  await screen.locator(".camera-still").waitFor();
  await shift(null);
  await page.locator('#xr-screen[data-camera-depth="active"]').waitFor();
  assert.equal(await screen.getAttribute("data-camera-track"), "tracked");
  await settings.tap();
  await control("freeze").tap();
  await trackState("lost");
  await shift(48);
  await trackState("tracked");
  for (const name of ["depth", "shadow", "light"]) await toggle(control(name), false);
  await section("Hands & performance");
  await toggle(control("saver"), true);
  await toggle(control("hands"), true);
  await page.locator('#xr-screen[data-camera-hands="Ready"]').waitFor();
  await settings.tap();
  await clayCentre(page, start - 7, start + 7);
  await settings.tap();
  await toggle(control("hands"), false);
  await toggle(control("saver"), false);
  await section("Hands & performance");
  await toggle(tracking, false);
  await trackState("off");
  offlineModel = true;
  await occlusion.tap();
  await page.locator('#xr-screen[data-camera-mask="error"]').waitFor();
  assert.equal(await occlusion.getAttribute("aria-pressed"), "false");
  offlineModel = false;
  await toggle(occlusion, true);
  await page.locator('#xr-screen[data-camera-mask="active"]').waitFor();
  await toggle(occlusion, false);
  await screen.getByRole("button", { name: "Exit", exact: true }).tap();
  await screen.waitFor({ state: "hidden" });
  await page.locator("#viewport canvas").first().waitFor();
  assert.equal(await screen.locator("video, [data-camera]").count(), 0);
  assert.ok(
    await page.evaluate(() =>
      window.cameraFixture.stream.getTracks().every((track) => track.readyState === "ended"),
    ),
  );

  await page.locator("#fit-options").tap();
  await page.locator("#sculpt-full-screen").tap();
  await screen.waitFor();
  await settings.tap();
  await panel.waitFor();
  assert.equal(await screen.locator("video, [data-camera]").count(), 0);
  assert.equal(await page.evaluate(() => window.cameraFixture.calls.length), 1);
  await screen.getByRole("button", { name: "Exit full screen", exact: true }).tap();
  await screen.waitFor({ state: "hidden" });
  assert.deepEqual(errors, []);
  console.log(`Camera tracking (+${Math.round(recovered - start)} px), recovery and mask passed`);
} catch (error) {
  const state = await page
    ?.evaluate(() => ({
      ...document.querySelector("#xr-screen")?.dataset,
      centre: window.cameraFixture?.centre,
      shift: window.cameraFixture?.shift,
      panel: document.getElementById("xr-settings")?.textContent,
    }))
    .catch(() => null);
  console.error({ state, assets, errors });
  throw error;
} finally {
  await browser?.close();
  await server.close();
}
