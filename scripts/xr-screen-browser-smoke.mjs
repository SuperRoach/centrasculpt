import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { preview } from "vite";

// Emulate a single-view AR runtime. Use real browser pointer capture, Three's
// session manager and the editor's default clay project.
const host = "127.0.0.1",
  port = 5317;
const capture = process.argv.includes("--capture");
const server = await preview({
  build: {
    outDir: process.argv[2] && !process.argv[2].startsWith("--") ? process.argv[2] : "dist",
  },
  preview: { host, port, strictPort: true },
});
function touchButtons(screen) {
  const action = (label) => screen.getByRole("button", { name: label, exact: true });
  return async (label) => {
    if (["Inspect", "Add", "Subtract", "Move", "Paint", "Smooth"].includes(label)) {
      await screen.locator('[data-action="tools"]').tap();
    } else if (
      ["Recenter", "Drag", "Depth", "Elastic", "Twist"].includes(label) &&
      !(await action(label).isVisible())
    ) {
      await action("Settings").tap();
    }
    await action(label).tap();
  };
}
let browser;
try {
  browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
  const page = await browser.newPage({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 844 },
  });
  const errors = [];
  page.on("pageerror", (error) => {
    errors.push(error.message);
    console.error(error.message);
  });
  page.setDefaultTimeout(15000);
  await page.addInitScript(() => {
    window.XRWebGLBinding = undefined;
    WebGL2RenderingContext.prototype.makeXRCompatible = async () => {};
    window.XRWebGLLayer = class {
      framebufferWidth = innerWidth;
      framebufferHeight = innerHeight;
      framebuffer = null;
      getViewport() {
        return { x: 0, y: 0, width: innerWidth, height: innerHeight };
      }
    };
    const transform = {
      position: { x: 0, y: 0, z: 0 },
      orientation: { x: 0, y: 0, z: 0, w: 1 },
      matrix: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
    };
    const view = {
      transform,
      projectionMatrix: new Float32Array([
        2.5, 0, 0, 0, 0, 1.2, 0, 0, 0, 0, -1, -1, 0, 0, -0.02, 0,
      ]),
    };
    class Session extends EventTarget {
      environmentBlendMode = "alpha-blend";
      visibilityState = "visible";
      inputSources = [];
      domOverlayState = { type: "screen" };
      async requestReferenceSpace() {
        return {};
      }
      updateRenderState() {}
      requestAnimationFrame(callback) {
        return requestAnimationFrame((time) =>
          callback(time, {
            session: this,
            getViewerPose: () => ({ transform, views: [view] }),
          }),
        );
      }
      cancelAnimationFrame(id) {
        cancelAnimationFrame(id);
      }
      async end() {
        this.dispatchEvent(new Event("end"));
      }
    }
    Object.defineProperty(navigator, "xr", {
      value: {
        isSessionSupported: async (mode) => mode === "immersive-ar",
        requestSession: async (mode, options) => {
          if (
            mode !== "immersive-ar" ||
            !options.optionalFeatures.includes("dom-overlay") ||
            options.domOverlay.root !== document.querySelector("#xr-screen")
          )
            throw new Error("Missing overlay");
          // A real XR compositor puts this element in the browser top layer.
          options.domOverlay.root.style.zIndex = "100000";
          return new Session();
        },
      },
    });
  });
  await page.goto(`http://${host}:${port}/`);
  // AR-only phones should never require a manual switch away from unavailable Studio.
  await page.getByRole("button", { name: "Enter AR", exact: true }).waitFor();
  assert.equal(await page.locator("#xr-environment").inputValue(), "passthrough");
  assert.ok(await page.locator(".xr-switch").isHidden());
  const screen = page.locator("#xr-screen");
  const status = screen.locator(":scope > output");
  const press = touchButtons(screen);
  await page.locator("#enter-vr").click();
  await screen.waitFor();
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  // The Android fullscreen notice sits above the DOM overlay. Its bottom
  // 80px must be clear even before the user has touched the scene.
  const checkLayout = async (clearance = 12) => {
    const layout = await screen.evaluate((root) => {
      const buttons = Array.from(root.querySelectorAll("button")).filter((b) => b.offsetWidth);
      const targets = buttons.map((button) => {
        const { x, y, width, height } = button.getBoundingClientRect();
        const hit = document.elementFromPoint(x + width / 2, y + height / 2);
        return {
          label: button.innerText,
          x,
          y,
          width,
          height,
          tappable: hit?.closest("button") === button,
        };
      });
      return {
        targets,
        centerClear: document.elementFromPoint(innerWidth / 2, innerHeight / 2) === root,
        primary: root.querySelectorAll(".fluid-control .fluid-caption").length,
      };
    });
    const { width, height } = page.viewportSize();
    assert.equal(layout.primary, 1);
    assert.equal(layout.targets.length, 5);
    assert.ok(layout.centerClear, `Clay obscured at ${width}x${height}`);
    for (const button of layout.targets) {
      const { x, y, width: w, height: h } = button;
      assert.ok(
        button.tappable &&
          w >= 44 &&
          h >= 44 &&
          x >= 0 &&
          y >= 0 &&
          x + w <= width &&
          y + h <= height - clearance,
        JSON.stringify(button),
      );
    }
  };
  const client = await page.context().newCDPSession(page);
  const touch = (type, ...points) =>
    client.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: points.map(([x, y], id) => ({ x, y, id })),
    });
  await checkLayout(80);
  const tools = screen.locator(".xr-tools");
  const initial = await tools.boundingBox();
  const symbol = await tools.locator(".fluid-symbol").first().boundingBox();
  // Hold the wheel trigger to verify that the bottom rail stays put.
  await touch("touchStart", [symbol.x + symbol.width / 2, symbol.y + symbol.height / 2]);
  await page.waitForFunction(
    () => getComputedStyle(document.querySelector("#xr-screen")).animationPlayState === "paused",
  );
  await touch("touchCancel");
  await page.waitForFunction(() =>
    document
      .querySelector("#xr-screen")
      .getAnimations({ subtree: true })
      .every((a) => a.playState === "finished"),
  );
  const settled = await tools.boundingBox();
  assert.ok(settled.y - initial.y >= 64);
  assert.equal(
    await status.locator("span").evaluate((hint) => getComputedStyle(hint).opacity),
    "0",
  );
  await checkLayout();
  await screen.getByText("Tap to place in front", { exact: true }).waitFor();
  await page.touchscreen.tap(195, 422);
  await screen.locator(".ar-message").filter({ hasText: "Placed in front" }).waitFor();
  await page.touchscreen.tap(195, 422);
  assert.match(await status.innerText(), /Selected/);
  await press("Undo");
  assert.equal(await status.innerText(), "Nothing to undo");
  await press("Add");
  // A pinch that dismisses a popup must never draw with its second finger.
  for (const action of ["settings", "tools"]) {
    const button = screen.locator(`[data-action="${action}"]`);
    await button.tap();
    assert.equal(await button.getAttribute("aria-expanded"), "true");
    await touch("touchStart", [28, 250]);
    await touch("touchStart", [28, 250], [195, 422]);
    await touch("touchMove", [18, 250], [210, 422]);
    await touch("touchEnd");
    assert.equal(await button.getAttribute("aria-expanded"), "false");
    await press("Undo");
    assert.equal(await status.innerText(), "Nothing to undo", `Pinch drew through ${action}`);
  }
  await press("Settings");
  const slider = screen.getByLabel("Brush size");
  await slider.tap({ trial: true });
  const size = await slider.inputValue();
  const box = await slider.boundingBox();
  const finger = [box.x + box.width / 2, box.y + box.height / 2];
  await touch("touchStart", finger);
  await touch("touchStart", finger, [28, 250]);
  await touch("touchEnd");
  assert.ok(await slider.isVisible(), "Second finger closed settings during slider adjustment");
  await slider.fill(size);
  await press("Settings");
  for (const label of ["Add", "Subtract"]) {
    await press(label);
    await touch("touchStart", [28, 250]);
    await touch("touchMove", [195, 422]);
    await touch("touchEnd");
    await press("Undo");
    assert.equal(await status.innerText(), "Nothing to undo");
    await page.touchscreen.tap(195, 422);
    await press("Undo");
    assert.equal(await status.innerText(), "Undone");
    await press("Undo");
    assert.equal(await status.innerText(), "Nothing to undo");
  }
  for (const end of ["touchEnd", "touchCancel"]) {
    await touch("touchStart", [195, 422]);
    await touch("touchMove", [210, 430]);
    await touch("touchMove", [230, 435]);
    await touch(end);
    if (end === "touchEnd") {
      await press("Undo");
      assert.equal(await status.innerText(), "Undone");
    }
  }
  await press("Undo");
  assert.equal(await status.innerText(), "Nothing to undo");
  await touch("touchStart", [195, 422]);
  await touch("touchStart", [195, 422], [265, 422]);
  await touch("touchMove", [135, 422], [295, 422]);
  await touch("touchEnd");
  await press("Undo");
  assert.equal(await status.innerText(), "Nothing to undo");
  await press("Recenter");
  await press("Inspect");
  await touch("touchStart", [105, 422]);
  await touch("touchMove", [195, 422]);
  await touch("touchEnd");
  assert.match(await status.innerText(), /Drag to rotate/);
  await press("Recenter");
  const active = screen.locator('[data-action="tools"]');
  const picker = await active.boundingBox();
  await touch("touchStart", [picker.x + 26, picker.y + 26]);
  await touch("touchMove", [picker.x + 26, picker.y - 14]);
  const smooth = screen.locator('[data-mode="smooth"]');
  await smooth.waitFor();
  const target = await smooth.boundingBox();
  await touch("touchMove", [target.x + target.width / 2, target.y + target.height / 2]);
  await touch("touchEnd");
  assert.equal(await smooth.getAttribute("aria-pressed"), "true");
  assert.equal(await active.getAttribute("aria-expanded"), "false");
  await press("Paint");
  await press("Settings");
  assert.ok(
    await screen.locator('[data-action="settings"]').evaluate((button) => {
      const style = getComputedStyle(button);
      return style.color !== style.backgroundColor;
    }),
    "Settings icon blends into the button",
  );
  await press("Purple");
  assert.equal(await screen.getByLabel("Paint colour").inputValue(), "#7655bf");
  await screen.getByLabel("Strength").fill("0.6");
  await screen.getByLabel("Brush size").fill("0.22");
  if (capture) await page.screenshot({ path: "work/phone-paint.png" });
  await press("Settings");
  await page.touchscreen.tap(195, 422);
  await press("Undo");
  assert.equal(await status.innerText(), "Undone");
  await press("Redo");
  assert.equal(await status.innerText(), "Redone");
  await touch("touchStart", [180, 422], [230, 422]);
  await touch("touchEnd");
  assert.equal(await status.innerText(), "Undone");
  await press("Move");
  await press("Settings");
  await screen.getByRole("slider", { name: "Move brush size" }).fill("0.35");
  await press("Settings");
  await page.touchscreen.tap(195, 422);
  await press("Undo");
  assert.equal(await status.innerText(), "Nothing to undo");
  for (const variant of ["Drag", "Depth", "Elastic", "Twist"]) {
    await press(variant);
    await touch("touchStart", [220, 425]);
    await touch("touchMove", [243, 397]);
    await touch("touchEnd");
    await screen.getByRole("button", { name: "Undo", exact: true }).waitFor();
    assert.match(
      await status.innerText(),
      /Clay moved/,
      variant + " · " + (await status.innerText()),
    );
    await press("Undo");
    assert.equal(await status.innerText(), "Undone");
    await press("Undo");
    assert.equal(await status.innerText(), "Nothing to undo");
  }
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const [width, height] of [
    [320, 568],
    [320, 650],
    [393, 854],
    [568, 320],
    [844, 390],
  ]) {
    await page.setViewportSize({ width, height });
    await press("Inspect");
    await checkLayout();
    await screen.locator('[data-action="tools"]').tap();
    const choices = await screen.locator("#xr-wheel button").evaluateAll((buttons) =>
      buttons.map((button) => {
        const { left, top, width, height } = button.getBoundingClientRect();
        return (
          width >= 44 &&
          height >= 44 &&
          left >= 0 &&
          top >= 0 &&
          left + width <= innerWidth &&
          top + height <= innerHeight &&
          document.elementFromPoint(left + width / 2, top + height / 2)?.closest("button") ===
            button
        );
      }),
    );
    assert.deepEqual(choices, Array(6).fill(true), `Picker at ${width}×${height}`);
    if (capture && (width === 568 || width === 320))
      await page.screenshot({ path: `work/phone-wheel-${width}.png` });
    await screen.getByRole("button", { name: "Move", exact: true }).tap();
    await press("Settings");
    await screen.getByRole("slider", { name: "Move brush size" }).waitFor();
    await press("Settings");
    await checkLayout();
    assert.ok(
      await screen.evaluate((root) =>
        root
          .getAnimations({ subtree: true })
          .every((animation) => animation.effect.getComputedTiming().duration === 0),
      ),
    );
  }
  await press("Exit AR");
  await screen.waitFor({ state: "hidden" });
  await page.locator("#enter-vr").click();
  await screen.waitFor();
  await checkLayout(80);
  assert.equal(await screen.locator('[data-mode="inspect"]').getAttribute("aria-pressed"), "true");
  await press("Exit AR");
  await screen.waitFor({ state: "hidden" });
  assert.deepEqual(errors, []);
  console.log("Mobile passthrough touch smoke passed");
  await page.close();
  await checkPhoneOptions(browser);
  await checkEntryHeader(browser);
} finally {
  await browser?.close();
  await server.close();
}

async function checkPhoneOptions(browser) {
  const page = await browser.newPage({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 360, height: 780 },
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.setDefaultTimeout(12000);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "xr", { configurable: true, value: undefined });
    // Only synthetic video can be requested by this regression test.
    window.cameraCalls = [];
    window.streams = [];
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      window.cameraCalls.push(constraints);
      if (window.cameraCalls.length === 1) throw new DOMException("Denied", "NotAllowedError");
      const canvas = document.createElement("canvas");
      canvas.width = 360;
      canvas.height = 780;
      const context = canvas.getContext("2d");
      context.fillStyle = "rgb(230, 18, 100)";
      context.fillRect(0, 0, 360, 780);
      const stream = canvas.captureStream(10);
      window.streams.push(stream);
      if (window.cameraCalls.length === 2)
        await new Promise((resolve) => {
          window.releasePermission = resolve;
        });
      return stream;
    };
  });
  await page.goto(`http://${host}:${port}/`);
  const entry = page.locator("#enter-vr");
  const dialog = page.locator("#phone-ar");
  const screen = page.locator("#xr-screen");
  const press = touchButtons(screen);
  const useCamera = () => dialog.getByRole("button", { name: "Use camera" }).tap();
  await page.locator("#header-save:enabled").waitFor();
  await page.locator("#fit-options").tap();
  await page.locator("#sculpt-full-screen").tap();
  await screen.waitFor();
  assert.equal(await screen.locator("video").count(), 0);
  if (capture) {
    await page.screenshot({ path: "work/phone-full.png" });
    await screen.locator('[data-action="tools"]').tap();
    await page.screenshot({ path: "work/phone-tools.png", animations: "disabled" });
    await screen.locator('[data-action="tools"]').tap();
  }
  await press("Add");
  await page.touchscreen.tap(180, 390);
  await press("Undo");
  assert.equal(await screen.locator(":scope > output").innerText(), "Undone");
  await press("Exit full screen");
  await page.waitForFunction(() => document.fullscreenElement === null);
  await screen.waitFor({ state: "hidden" });
  assert.equal(await page.evaluate(() => window.cameraCalls.length), 0);
  await page.getByRole("button", { name: "AR options" }).tap();
  await dialog.waitFor();
  assert.match(await dialog.innerText(), /Google Play Services for AR/);
  assert.equal(await page.evaluate(() => window.cameraCalls.length), 0);
  await useCamera();
  await dialog.getByText(/Camera access is off/).waitFor();
  assert.equal(await screen.isVisible(), false);
  await useCamera();
  await page.waitForFunction(() => window.streams.length === 1);
  await dialog.getByRole("button", { name: "Close" }).tap();
  await page.evaluate(() => window.releasePermission());
  await page.waitForFunction(() => window.streams[0].getTracks()[0].readyState === "ended");
  assert.equal(await screen.isVisible(), false);
  await entry.tap();
  await useCamera();
  await screen.waitFor();
  await page.waitForFunction(() => document.querySelector("#xr-screen video")?.readyState >= 2);
  const requested = await page.evaluate(() => window.cameraCalls.at(-1));
  assert.equal(requested.audio, false);
  assert.equal(requested.video.facingMode.ideal, "environment");
  const prompt = screen.getByText("Tap to position · Tracking off");
  await prompt.waitFor();
  await page.touchscreen.tap(180, 390);
  await prompt.waitFor({ state: "hidden" });
  await page.touchscreen.tap(180, 390);
  assert.match(await screen.locator(":scope > output").innerText(), /Selected/);
  await press("Add");
  await page.touchscreen.tap(180, 390);
  await press("Undo");
  assert.equal(await screen.locator(":scope > output").innerText(), "Undone");
  await press("Move");
  await press("Elastic");
  const client = await page.context().newCDPSession(page);
  await client.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: 32, y: 210 }],
  });
  await client.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [{ x: 180, y: 390 }],
  });
  await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  assert.equal(await screen.locator('[data-move="elastic"]').getAttribute("aria-pressed"), "true");
  await press("Undo");
  assert.equal(await screen.locator(":scope > output").innerText(), "Nothing to undo");
  await client.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: 180, y: 390 }],
  });
  await client.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [{ x: 202, y: 378 }],
  });
  await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await screen.getByText(/Clay moved/).waitFor();
  await press("Undo");
  await page.setViewportSize({ width: 780, height: 360 });
  await page.waitForFunction(
    () =>
      document.querySelector("#xr-screen canvas").width >
      document.querySelector("#xr-screen canvas").height,
  );
  await press("Inspect");
  await page.touchscreen.tap(390, 180);
  assert.match(await screen.locator(":scope > output").innerText(), /Selected/);
  await press("Exit");
  await screen.waitFor({ state: "hidden" });
  await page.locator("#viewport canvas").first().waitFor();
  assert.ok(await page.evaluate(() => window.streams.every((s) => !s.active)));
  await entry.tap();
  await useCamera();
  await screen.waitFor();
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  await screen.waitFor({ state: "hidden" });
  assert.ok(await page.evaluate(() => window.streams.every((s) => !s.active)));
  await entry.tap();
  await page.evaluate(() => {
    Object.defineProperty(navigator, "xr", {
      value: {
        isSessionSupported: async (mode) => mode === "immersive-ar",
        requestSession: async () => {
          throw new DOMException("Denied", "NotAllowedError");
        },
      },
    });
  });
  await dialog.getByRole("button", { name: "Check again" }).tap();
  await dialog.getByRole("button", { name: "Enter AR" }).tap();
  await dialog.getByText(/AR couldn’t start/).waitFor();
  await dialog.getByRole("button", { name: "Close" }).tap();
  assert.equal(await entry.innerText(), "Enter AR");
  assert.equal(await page.evaluate(() => window.cameraCalls.length), 4);
  assert.deepEqual(errors, []);
  await page.close();
  console.log("Phone AR retry and camera sculpting passed");
}

async function checkEntryHeader(browser) {
  for (const touch of [true, false]) {
    const page = await browser.newPage({
      hasTouch: touch,
      isMobile: touch,
      reducedMotion: "reduce",
    });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript(() => {
      window.requests = [];
      Object.defineProperty(navigator, "xr", {
        value: {
          isSessionSupported: async () => true,
          requestSession: async (mode) => {
            window.requests.push(mode);
            throw new DOMException("Test denial", "NotAllowedError");
          },
        },
      });
    });
    await page.goto(`http://${host}:${port}/`);
    const menu = page.getByRole("combobox", { name: "Environment", exact: true });
    const button = page.locator("#enter-vr");
    await menu.waitFor();
    await page.locator("#header-save:enabled").waitFor();
    for (const width of [1366, 800, 461, 390, 375, 361, 320]) {
      await page.setViewportSize({ width, height: 780 });
      for (const mode of ["studio", "passthrough"]) {
        await menu.selectOption(mode);
        assert.equal(
          await button.innerText(),
          mode === "studio"
            ? "Enter Studio"
            : touch || width <= 760
              ? "Enter AR"
              : "Enter Passthrough",
        );
        const bounds = await page.evaluate(() => {
          const bar = document.querySelector("#app > header").getBoundingClientRect();
          return [
            "project-menu-toggle",
            "enter-vr",
            "xr-environment",
            "workspace-help",
            "header-save",
          ].map((id) => {
            const control = document.getElementById(id);
            const r = control.getBoundingClientRect();
            return {
              id,
              left: r.left,
              right: r.right,
              fits:
                r.width >= 44 &&
                r.height >= 44 &&
                r.top >= bar.top &&
                r.bottom <= bar.bottom &&
                r.right <= bar.right &&
                control.contains(
                  document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2),
                ),
            };
          });
        });
        assert.ok(
          bounds.every((b, i) => b.fits && (!i || b.left >= bounds[i - 1].right)),
          JSON.stringify({ width, mode, bounds }),
        );
      }
    }
    assert.deepEqual(await page.evaluate(() => window.requests), []);
    await menu.focus();
    await page.keyboard.press("Shift+Tab");
    assert.ok(await button.evaluate((b) => document.activeElement === b));
    await page.keyboard.press("Enter");
    assert.deepEqual(await page.evaluate(() => window.requests), ["immersive-ar"]);
    assert.deepEqual(errors, []);
    await page.close();
  }
  const desktop = await browser.newPage();
  await desktop.addInitScript(() => Object.defineProperty(navigator, "xr", { value: undefined }));
  await desktop.goto(`http://${host}:${port}/`);
  await desktop.locator("#xr-setup").waitFor();
  assert.ok(await desktop.locator("#enter-vr").isHidden());
  assert.ok(await desktop.locator(".xr-switch").isHidden());
  await desktop.close();
  console.log("Single-row XR entry, mode selection and keyboard activation passed");
}
