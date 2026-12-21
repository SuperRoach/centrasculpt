import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { preview } from "vite";

// Emulate a single-view AR runtime. Use real browser pointer capture, Three's
// session manager and the editor's default clay project.
const host = "127.0.0.1",
  port = 5317;
const server = await preview({ preview: { host, port, strictPort: true } });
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
  await page.locator("#xr-environment").selectOption("passthrough");
  const screen = page.locator("#xr-screen");
  const status = screen.locator("output");
  const press = (label) => screen.getByRole("button", { name: label, exact: true }).tap();
  await page.locator("#enter-vr").click();
  await screen.waitFor();
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  await page.touchscreen.tap(195, 422);
  assert.match(await status.innerText(), /Selected/);
  await press("Undo");
  assert.equal(await status.innerText(), "Nothing to undo");
  for (const label of ["Add", "Subtract"]) {
    await press(label);
    await page.touchscreen.tap(195, 422);
    await press("Undo");
    assert.equal(await status.innerText(), "Undone");
    await press("Undo");
    assert.equal(await status.innerText(), "Nothing to undo");
  }
  const client = await page.context().newCDPSession(page);
  const touch = (type, ...points) =>
    client.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: points.map(([x, y], id) => ({ x, y, id })),
    });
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
  await press("Move");
  await screen.getByRole("slider", { name: "Move brush size" }).fill("0.35");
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
  for (const [width, height] of [
    [320, 650],
    [844, 390],
  ]) {
    await page.setViewportSize({ width, height });
    for (const element of await screen.locator(".xr-screen-bar").all()) {
      const bar = await element.boundingBox();
      assert.ok(
        bar && bar.x >= 0 && bar.x + bar.width <= width && bar.y + bar.height <= height,
        JSON.stringify(bar),
      );
    }
  }
  await press("Exit AR");
  await screen.waitFor({ state: "hidden" });
  await page.locator("#enter-vr").click();
  await screen.waitFor();
  assert.equal(await screen.locator('[aria-pressed="true"]').innerText(), "Inspect");
  await press("Exit AR");
  await screen.waitFor({ state: "hidden" });
  assert.deepEqual(errors, []);
  console.log("Mobile passthrough touch smoke passed");
} finally {
  await browser?.close();
  await server.close();
}
