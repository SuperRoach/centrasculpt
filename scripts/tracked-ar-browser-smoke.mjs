import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "@playwright/test";
import { preview } from "vite";

const host = "127.0.0.1",
  port = 5376;
const server = await preview({ preview: { host, port, strictPort: true } });
let browser;
try {
  browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
  const page = await browser.newPage({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 844 },
  });
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on("pageerror", (e) => {
    errors.push(e.message);
    console.error(e.message);
  });
  page.on("console", (m) => {
    if (m.type() === "error") {
      errors.push(m.text());
      console.error(m.text());
    }
  });
  await page.addInitScript(() => {
    // A tiny real GL cube keeps the optional probe path testable in software WebGL.
    window.XRWebGLBinding = class {
      constructor(_session, gl) {
        this.gl = gl;
      }
      getReflectionCubeMap() {
        if (!window.reflection) return null;
        const gl = this.gl;
        const previous = gl.getParameter(gl.TEXTURE_BINDING_CUBE_MAP);
        const cube = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_CUBE_MAP, cube);
        gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        for (let face = 0; face < 6; face++)
          gl.texImage2D(
            gl.TEXTURE_CUBE_MAP_POSITIVE_X + face,
            0,
            gl.RGBA,
            1,
            1,
            0,
            gl.RGBA,
            gl.UNSIGNED_BYTE,
            new Uint8Array(window.reflection),
          );
        gl.bindTexture(gl.TEXTURE_CUBE_MAP, previous);
        window.reflected = window.reflection[2];
        return cube;
      }
    };
    window.reflected = null;
    window.pulses = [];
    Object.defineProperty(navigator, "vibrate", {
      value: (ms) => {
        window.pulses.push(ms);
        return true;
      },
    });
    window.XRRigidTransform = class {
      constructor(position, orientation) {
        this.position = position;
        this.orientation = orientation;
      }
    };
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
    const data = new Uint16Array([300, 3000, 300, 3000]);
    // A broad plane of millimetre depth values. Move it in front of the
    // supporting wall to test contact feedback while occlusion is off.
    const plane = new Uint16Array(96 * 96);
    // A tilted phone at a desk, with low-resolution depth and alternating
    // sensor rows in front of / behind an otherwise smooth support plane.
    const s = Math.SQRT1_2;
    const tilt = {
      position: transform.position,
      orientation: { x: -Math.sin(Math.PI / 8), y: 0, z: 0, w: Math.cos(Math.PI / 8) },
      matrix: new Float32Array([1, 0, 0, 0, 0, s, -s, 0, 0, s, s, 0, 0, 0, 0, 1]),
    };
    const desk = new Uint16Array(48 * 48);
    for (let row = 0; row < 48; row++) {
      const z = 820 / (1 + ((2 * row + 1) / 48 - 1) / 1.2);
      desk.fill(Math.round(z + (row % 2 ? -18 : 18)), row * 48, (row + 1) * 48);
    }
    const edgeDesk = desk.map((mm, i) => (i % 48 >= 28 ? mm + 500 : mm));
    window.hitX = 0;
    window.hitFrames = 0;
    window.wall = true;
    window.wallMetres = 0.36;
    window.planeMM = 360;
    window.rejected = false;
    window.newSources = 0;
    window.cancelled = 0;
    window.lostFrames = 0;
    window.exitRequests = 0;
    const persistent = new Map();
    const light = {
      primaryLightDirection: { x: 0, y: 0.3, z: 1 },
      primaryLightIntensity: { x: 0.1, y: 0.2, z: 3 },
      sphericalHarmonicsCoefficients: new Float32Array([1, 1, 1, ...Array(24).fill(0)]),
    };
    window.sample = (mode = "alpha") =>
      new Promise((resolve) => {
        window.sampleMode = mode;
        window.readRow = resolve;
      });
    class Session extends EventTarget {
      environmentBlendMode = "alpha-blend";
      visibilityState = "visible";
      inputSources = [];
      domOverlayState = { type: "screen" };
      enabledFeatures = [
        "depth-sensing",
        "dom-overlay",
        ...(window.noSurface ? [] : ["hit-test"]),
        ...(window.basicAR ? [] : ["anchors", "light-estimation"]),
      ];
      trackedAnchors = new Set();
      async requestLightProbe() {
        if (window.rejectProbe) throw new DOMException("No light probe", "NotSupportedError");
        const probe = Object.assign(new EventTarget(), { probeSpace: { transform } });
        window.changeReflection = () => probe.dispatchEvent(new Event("reflectionchange"));
        return probe;
      }
      anchor(pose) {
        const anchor = {
          anchorSpace: { transform: pose },
          delete: () => this.trackedAnchors.delete(anchor),
          async requestPersistentHandle() {
            persistent.set("wall", pose);
            return "wall";
          },
        };
        this.trackedAnchors.add(anchor);
        return anchor;
      }
      async restorePersistentAnchor(handle) {
        const pose = persistent.get(handle);
        if (window.desk && pose) return this.anchor(pose);
        if (!pose || pose.position.z !== -1.2) throw new Error("Missing saved wall anchor");
        // The next session has a new origin. Restoring should move the model
        // off the right of the display, rather than reuse stale coordinates.
        return this.anchor({ ...pose, position: { ...pose.position, x: 2 } });
      }
      async deletePersistentAnchor(handle) {
        if (!persistent.delete(handle)) throw new Error("Unknown anchor");
        this.trackedAnchors.clear();
      }
      depthUsage = "cpu-optimized";
      depthDataFormat = "luminance-alpha";
      async requestReferenceSpace(kind) {
        const space = new EventTarget();
        if (kind !== "viewer") window.referenceSpace = space;
        return space;
      }
      async requestHitTestSource() {
        window.hitFrames = 0;
        if (window.rejectSource) {
          window.rejected = true;
          throw new DOMException("No surface tracking", "NotSupportedError");
        }
        window.newSources++;
        return {
          cancel() {
            window.cancelled++;
          },
        };
      }
      updateRenderState() {}
      requestAnimationFrame(callback) {
        return requestAnimationFrame((time) => {
          callback(time, {
            session: this,
            createAnchor: async (pose) => {
              window.anchorRequests++;
              return this.anchor(pose);
            },
            trackedAnchors: window.anchorLost ? new Set() : this.trackedAnchors,
            getPose: (space) => space,
            getLightEstimate: () =>
              window.missingLight
                ? null
                : window.sideLight
                  ? {
                      ...light,
                      primaryLightDirection: { x: window.sideLight, y: 1, z: 0 },
                      primaryLightIntensity: { x: 1, y: 1, z: 1 },
                    }
                  : light,
            getViewerPose: () => {
              if (window.desk) return { transform: tilt, views: [{ ...view, transform: tilt }] };
              if (!window.poseLost) return { transform, views: [view] };
              window.lostFrames++;
              return null;
            },
            getDepthInformation: () =>
              window.missing
                ? null
                : window.desk
                  ? {
                      width: 48,
                      height: 48,
                      data: window.edgeDesk ? edgeDesk.buffer : desk.buffer,
                      rawValueToMeters: 0.001,
                      normDepthBufferFromNormView: transform,
                    }
                  : {
                      width: window.planeMM ? 96 : 2,
                      height: window.planeMM ? 96 : 2,
                      data: window.planeMM ? plane.fill(window.planeMM).buffer : data.buffer,
                      rawValueToMeters: 0.001,
                      normDepthBufferFromNormView: transform,
                    },
            getHitTestResults: () => {
              window.hitFrames++;
              if (window.noHits) return [];
              const hit = window.desk
                ? {
                    position: { x: 0, y: -0.82 * s, z: -0.82 * s },
                    orientation: transform.orientation,
                  }
                : window.wall
                  ? {
                      position: { x: window.hitX, y: 0, z: -window.wallMetres },
                      orientation: { x: Math.SQRT1_2, y: 0, z: 0, w: Math.SQRT1_2 },
                    }
                  : {
                      position: { x: window.hitX, y: -0.26, z: -0.95 },
                      orientation: transform.orientation,
                    };
              return [{ getPose: () => ({ transform: hit }) }];
            },
          });
          if (!window.readRow) return;
          const gl = document.querySelector("#viewport > canvas").getContext("webgl2");
          if (window.sampleMode === "profile") {
            const bytes = new Uint8Array(innerHeight * 4);
            gl.readPixels(innerWidth / 2, 0, 1, innerHeight, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
            window.readRow(Array.from(bytes.filter((_, i) => i % 4 === 3)).reverse());
            window.readRow = null;
            return;
          }
          if (window.sampleMode === "shadow" || window.sampleMode === "footprint") {
            const pixels = new Uint8Array(innerWidth * innerHeight * 4);
            gl.readPixels(0, 0, innerWidth, innerHeight, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
            let partial = 0,
              opaque = 0,
              clayX = 0,
              shadowX = 0,
              weight = 0;
            for (let i = 3; i < pixels.length; i += 4) {
              const x = (i >> 2) % innerWidth;
              if (pixels[i] > 240) {
                opaque++;
                clayX += x;
              } else if (pixels[i] > 4 && pixels[i] < 160) {
                partial++;
                shadowX += pixels[i] * x;
                weight += pixels[i];
              }
            }
            window.readRow(
              window.sampleMode === "shadow"
                ? partial
                : {
                    area: opaque,
                    x: clayX / opaque,
                    shadowX: shadowX / weight,
                  },
            );
            window.readRow = null;
            return;
          }
          const bytes = new Uint8Array(innerWidth * 4);
          gl.readPixels(
            0,
            Math.floor(innerHeight / 2),
            innerWidth,
            1,
            gl.RGBA,
            gl.UNSIGNED_BYTE,
            bytes,
          );
          if (window.sampleMode === "colour") {
            window.readRow(bytes.reduce((sum, byte, i) => sum + (i % 4 === 2 ? byte : 0), 0));
            window.readRow = null;
            return;
          }
          const alpha = bytes.filter((_, i) => i % 4 === 3);
          if (window.sampleMode === "centre") {
            // The thin ring cannot paint a solid patch across its hollow centre.
            window.readRow(alpha.slice(175, 215).every((v) => v > 240));
            window.readRow = null;
            return;
          }
          window.readRow([
            alpha.slice(0, 195).filter((v) => v > 0).length,
            alpha.slice(195).filter((v) => v > 0).length,
          ]);
          window.readRow = null;
        });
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
        isSessionSupported: async (mode) => ["immersive-vr", "immersive-ar"].includes(mode),
        requestSession: async (mode, options) => {
          if (mode !== "immersive-ar") throw new Error("Phone selected the wrong XR mode");
          if (
            !options.optionalFeatures.includes("hit-test") ||
            !options.optionalFeatures.includes("anchors") ||
            !options.optionalFeatures.includes("light-estimation") ||
            !options.optionalFeatures.includes("depth-sensing") ||
            !options.depthSensing.usagePreference.includes("cpu-optimized")
          )
            throw new Error("Missing optional AR features");
          options.domOverlay.root.style.zIndex = "100000";
          // Android can promote the overlay to fullscreen before the WebXR
          // session promise resolves. The plain camera fallback must not exit it.
          Object.defineProperty(document, "fullscreenElement", {
            value: options.domOverlay.root,
            configurable: true,
          });
          document.exitFullscreen = async () => {
            window.exitRequests++;
          };
          document.dispatchEvent(new Event("fullscreenchange"));
          delete document.fullscreenElement;
          window.anchorRequests = 0;
          const session = new Session();
          window.interruptAR = () => {
            session.visibilityState = "hidden";
            session.dispatchEvent(new Event("visibilitychange"));
            session.domOverlayState = null;
            session.dispatchEvent(new Event("end"));
          };
          return session;
        },
      },
    });
  });
  await page.goto(`http://${host}:${port}/`);
  const root = page.locator("#xr-screen");
  const settings = () => root.locator('[data-action="settings"]').tap();
  const control = (name) => root.locator(`[data-ar="${name}"]`);
  const row = async () => page.evaluate(() => window.sample());
  const centre = () => page.evaluate(() => window.sample("centre"));
  const anchors = () => root.locator("summary").filter({ hasText: "Anchors" }).tap();
  const anchorState = root.locator("[data-anchor-state]");
  const placement = root.locator(".ar-message");
  const ring = placement.filter({ hasText: /Tap anywhere to place on the ring/i });
  const placed = placement.filter({ hasText: /^Placed/i });
  const enter = async (openSettings = true) => {
    await page.getByRole("button", { name: "Enter AR", exact: true }).click();
    await root.waitFor();
    if (openSettings) await settings();
  };
  const exit = async () => {
    await root.locator('[data-action="exit"]').tap();
    await root.waitFor({ state: "hidden" });
    assert.ok(
      await page.evaluate(() => window.newSources === window.cancelled),
      "Every hit-test source should have been released",
    );
  };

  // The first view has clay and an optional target before the first hit.
  const target = root.locator(".ar-target");
  const searching = root.locator(".ar-target:not(.ready)");
  const ready = root.locator(".ar-target.ready");
  await page.evaluate(() => {
    window.missing = true;
    window.noHits = true;
  });
  await enter(false);
  await searching.waitFor();
  assert.ok(await centre(), "Clay is visible at launch without a placement tap");
  assert.equal(await page.evaluate(() => window.exitRequests), 0);
  await page.touchscreen.tap(195, 422);
  assert.ok(await searching.isVisible(), "Early tap keeps looking");
  assert.equal(await page.evaluate(() => window.newSources), 1);
  await page.evaluate(() => {
    window.missing = false;
  });
  // A consistent flat depth patch can find the wall before native hit tests.
  await ready.waitFor();
  assert.ok(await centre(), "Delayed near depth cannot hide the floating model");
  assert.equal(
    await page.evaluate(() => window.pulses.length),
    1,
    "One pulse for the first valid target",
  );
  await page.touchscreen.tap(195, 422);
  await placed.filter({ hasText: "Placed on surface" }).waitFor();
  assert.ok(await target.isHidden());
  assert.ok(await centre());
  assert.equal(await page.evaluate(() => window.pulses.length), 2, "One more pulse on placement");
  await page.evaluate(() => window.interruptAR());
  await root.waitFor({ state: "hidden" });
  await page.locator("body:not(.xr-blocked) #header-save:enabled").waitFor();
  await page.waitForFunction(() => {
    const canvas = document.querySelector("#viewport > canvas");
    return canvas.width > 0 && canvas.height === canvas.parentElement.clientHeight;
  });
  assert.ok(await page.evaluate(() => window.newSources === window.cancelled));
  await page.evaluate(() => {
    window.noHits = false;
    window.missing = true;
  });
  await enter(false);
  await ready.waitFor();
  await page.touchscreen.tap(115, 422);
  await target.waitFor({ state: "hidden" });
  assert.match(await root.locator(":scope > output").textContent(), /Selected/);
  assert.ok(await placed.isHidden());
  await exit();
  await page.evaluate(() => {
    window.missing = false;
  });
  await enter(false);
  await ready.waitFor();
  await settings();
  assert.ok(await target.isHidden());
  await control("occlude").filter({ hasText: "Off" }).waitFor();
  await control("light").filter({ hasText: "On" }).waitFor();
  assert.equal(await control("light").getAttribute("aria-pressed"), "true");
  await control("place").filter({ hasText: "Place on surface" }).tap();
  await ring.waitFor();
  assert.ok(await centre(), "Close wall preview shows clay inside the ring");
  await page.evaluate(() => {
    window.poseLost = true;
  });
  await page.waitForFunction(() => window.lostFrames >= 2);
  await page.touchscreen.tap(195, 422);
  assert.ok(await placed.isHidden(), "A tap with tracking lost cannot commit a stale pose");
  await page.evaluate(() => {
    window.poseLost = false;
  });
  await ring.waitFor();
  assert.ok(await centre(), "The preview returns after tracking resumes");
  await page.touchscreen.tap(195, 422);
  await placed.waitFor();
  assert.ok(await centre(), "The model is still visible after placing it 36 cm away");
  await settings();
  await control("occlude").filter({ hasText: "On" }).waitFor();
  await control("place").filter({ hasText: "Place on surface" }).waitFor();
  await page.evaluate(() => {
    window.wall = false;
    window.wallMetres = 1.2;
    window.planeMM = 0;
  });
  await root.locator('[data-action="reset"]').tap();
  await row();
  const released = await page.evaluate(() => window.cancelled);
  assert.ok(released >= 1, "Committing placement cancels surface detection");
  await settings();
  await control("occlude").filter({ hasText: "Off" }).tap();
  await control("occlude").filter({ hasText: "On" }).waitFor();
  assert.equal(await control("fit").getAttribute("aria-pressed"), "true");
  const covered = await row();
  console.log("Rendered opaque pixels per half with near real object on left", covered);
  assert.ok(covered[0] <= 1 && covered[1] > 50);
  // Only the DOM overlay is part of the simulated XR session.
  await root.locator("#xr-settings").screenshot({ path: "work/tracked-ar-settings.png" });
  await settings();
  const choose = async (name) => {
    await root.locator('[data-action="tools"]').tap();
    await root.getByRole("button", { name, exact: true }).tap();
  };
  await choose("Add");
  await page.touchscreen.tap(140, 422);
  await root.getByRole("button", { name: "Undo", exact: true }).tap();
  assert.equal(
    await root.locator(":scope > output").textContent(),
    "Nothing to undo",
    "covered clay is protected",
  );
  await choose("Inspect");
  await page.touchscreen.tap(250, 422);
  assert.match(
    await root.locator(":scope > output").textContent(),
    /Selected/,
    "visible clay is selectable",
  );
  await page.touchscreen.tap(140, 422);
  assert.doesNotMatch(
    await root.locator(":scope > output").textContent(),
    /Selected/,
    "covered clay is hidden",
  );
  await choose("Inspect");
  await settings();
  await control("occlude").tap();
  const clear = await row();
  console.log("Occlusion off", clear);
  assert.ok(clear[0] > 50 && clear[1] > 50);

  // Compare the default room light with a manual opt-out and the studio fallback.
  const colour = () => page.evaluate(() => window.sample("colour"));
  await control("light").filter({ hasText: "On" }).waitFor();
  const room = await colour();
  await control("light").tap();
  await control("light").filter({ hasText: "Off" }).waitFor();
  const studio = await colour();
  const blueChange = Math.abs(room - studio) / (clear[0] + clear[1]);
  console.log("Average change in blue per clay pixel under a blue light", blueChange);
  assert.ok(blueChange > 5, "The blue room light visibly changes the clay by default");
  await control("light").filter({ hasText: "Off" }).tap();
  await control("light").filter({ hasText: "On" }).waitFor();
  assert.notEqual(await colour(), studio, "Room lighting affects the rendered clay");
  await page.evaluate(() => {
    window.missingLight = true;
  });
  await control("light").filter({ hasText: "Waiting" }).waitFor();
  assert.equal(await colour(), studio, "Expired light readings restore studio lighting");
  await control("light").tap();
  await control("light").filter({ hasText: "Off" }).waitFor();
  await control("occlude").tap();
  await page.evaluate(() => {
    window.missing = true;
  });
  assert.deepEqual(await row(), clear, "missing depth clears mask");
  await control("actual").tap();
  const actual = await row();
  console.log("Actual size", actual);
  assert.ok(actual[0] > 0 && actual[0] < clear[0]);
  await settings();
  assert.equal(await control("actual").getAttribute("aria-pressed"), "true");
  await control("fit").tap();
  assert.deepEqual(await row(), clear);
  await settings();
  await control("place").tap();
  await ring.waitFor();
  await page.touchscreen.tap(195, 422);
  await page.waitForFunction((n) => window.cancelled === n, released + 1);

  // Two hits in reference space produce a distance without scaling the model.
  await settings();
  await root.locator("summary").filter({ hasText: "Surfaces & measurements" }).tap();
  assert.equal(await control("surface").inputValue(), "auto");
  await control("measure").tap();
  await root.getByText("Tap to mark the first spot").waitFor();
  await page.touchscreen.tap(195, 422);
  await page.evaluate(() => {
    window.hitX = 0.3;
  });
  await root.getByText(/≈ 30 cm.*Tap to finish/).waitFor();
  await page.touchscreen.tap(195, 422);
  await page.waitForFunction((n) => window.cancelled === n, released + 2);
  await page.evaluate(() => {
    window.hitX = 0;
  });
  await root.getByText("≈ 30 cm", { exact: true }).waitFor();
  await settings();
  await control("measure").filter({ hasText: "Clear measurement" }).tap();
  await control("measure").filter({ hasText: "Measure distance" }).waitFor();

  // A horizontal surface must not be accepted while looking for a wall.
  await control("surface").selectOption("wall");
  await control("place").tap();
  await page.waitForFunction(() => window.hitFrames >= 2);
  await root.getByText(/Aim at a wall/).waitFor();
  await page.touchscreen.tap(195, 422);
  assert.equal(await page.evaluate(() => window.cancelled), released + 2);
  await page.evaluate(() => {
    window.wall = true;
    window.planeMM = 1200;
    window.missing = false;
  });
  await ring.waitFor();
  await page.touchscreen.tap(195, 422);
  await page.waitForFunction((n) => window.cancelled === n, released + 3);
  await settings();
  await anchors();
  await control("save-anchor").tap();
  await anchorState.filter({ hasText: "Tracking saved anchor" }).waitFor();
  assert.ok(await control("forget-anchor").isVisible());
  await control("occlude").filter({ hasText: "On" }).tap();
  await control("light").filter({ hasText: "Off" }).waitFor();
  await root.locator("summary").filter({ hasText: "Depth tools" }).tap();
  const state = root.locator("[data-depth-state]");
  const partialPixels = () => page.evaluate(() => window.sample("shadow"));
  assert.equal(await control("shadow").getAttribute("aria-pressed"), "true");
  const wallShadow = await partialPixels();
  await control("shadow").tap();
  assert.equal(await control("shadow").getAttribute("aria-pressed"), "false");
  const unshadowed = await partialPixels();
  assert.ok(wallShadow > unshadowed + 100, "Default shadow works with occlusion off");
  await control("shadow").tap();
  assert.equal(await control("shadow").getAttribute("aria-pressed"), "true");
  assert.ok(
    (await partialPixels()) > unshadowed + 100,
    "A shadow should extend beyond the clay on the wall",
  );
  await control("collision").tap();
  await page.evaluate(() => {
    window.planeMM = 950;
  });
  await state.filter({ hasText: /Possible overlap/ }).waitFor();
  await page.evaluate(() => {
    window.missing = true;
  });
  await state.filter({ hasText: /Waiting for depth/ }).waitFor();
  assert.equal(await partialPixels(), unshadowed, "Lost depth leaves no stale shadow");
  await control("collision").tap();
  await control("shadow").tap();

  // The scanner can request independent depth samples while occlusion is off.
  await control("scan").tap();
  await settings();
  const scan = root.locator("[data-scan-state]");
  await scan.filter({ hasText: /^0 points .*Scanning/ }).waitFor();
  await page.evaluate(() => {
    window.planeMM = 1200;
    window.missing = false;
  });
  await scan.filter({ hasText: /^[1-9].*points .*Scanning/ }).waitFor();
  await control("points").tap();
  assert.equal(await control("points").getAttribute("aria-pressed"), "false");
  const downloading = page.waitForEvent("download");
  await control("export").tap();
  const download = await downloading;
  assert.match(download.suggestedFilename(), /\.ply$/);
  const ply = await readFile(await download.path(), "utf8");
  const [header, body] = ply.trimEnd().split("end_header\n");
  assert.match(header, /^ply\nformat ascii 1\.0/);
  const vertices = body.split("\n");
  assert.equal(vertices.length, Number(header.match(/element vertex (\d+)/)[1]));
  assert.ok(vertices.length > 100);
  assert.ok(
    vertices.every((line) => {
      const xyz = line.split(" ").map(Number);
      return xyz.length === 3 && xyz.every(Number.isFinite) && Math.abs(xyz[2] + 1.2) < 1e-5;
    }),
    "Every point should be on the simulated wall, measured in metres",
  );
  await scan.filter({ hasText: "Paused" }).waitFor();
  assert.match(await page.textContent("#history-info"), /^0 undo · 0 redo$/);
  await control("convert").tap();
  const history = (text) =>
    page.waitForFunction(
      (expected) => document.querySelector("#history-info").textContent === expected,
      text,
    );
  await history("1 undo · 0 redo");
  await root.getByRole("button", { name: "Undo", exact: true }).waitFor();
  assert.equal(await control("actual").getAttribute("aria-pressed"), "true");
  const wall = await row();
  await root.locator('[data-action="undo"]').tap();
  await history("0 undo · 1 redo");
  const withoutScan = await row();
  assert.ok(wall[0] > withoutScan[0] && wall[1] > withoutScan[1], "Undo removes the wall layer");
  await root.locator('[data-action="redo"]').tap();
  await history("1 undo · 0 redo");
  assert.deepEqual(await row(), wall, "Redo restores the wall at the same scale");

  // Tap away from the small original model to sculpt only the wall. The
  // desktop history display refreshes after undo while XR owns brush edits.
  await page.touchscreen.tap(88, 422);
  await root.locator(":scope > output").filter({ hasText: "Selected Room scan" }).waitFor();
  await choose("Add");
  await page.touchscreen.tap(88, 422);
  await root.getByRole("button", { name: "Undo", exact: true }).tap();
  await history("1 undo · 1 redo");
  assert.deepEqual(await row(), wall, "Undoing Add leaves the scan intact");
  await root.locator('[data-action="redo"]').tap();
  await history("2 undo · 0 redo");
  await root.locator('[data-action="undo"]').tap();
  await history("1 undo · 1 redo");
  await root.locator('[data-action="undo"]').tap();
  await history("0 undo · 2 redo");
  assert.deepEqual(await row(), withoutScan, "The second undo removes the scan");
  await settings();
  await control("clear").tap();
  assert.ok(await control("export").isHidden());
  assert.ok(await control("convert").isHidden());
  assert.equal(await scan.textContent(), "");

  // A reset invalidates every saved point in the old reference space.
  await settings();
  await choose("Add");
  await settings();
  await control("scan").tap();
  await root.getByText("Inspect", { exact: true }).first().waitFor();
  await root.locator(".ar-message").filter({ hasText: "Scanning" }).waitFor();
  await choose("Smooth");
  await settings();
  await scan.filter({ hasText: "Paused" }).waitFor();
  await control("scan").tap();
  await settings();
  await scan.filter({ hasText: /^[1-9].*points .*Scanning/ }).waitFor();
  await root.locator("#xr-settings").screenshot({ path: "work/tracked-ar-scan.png" });
  // Reset in the same task as Convert, before the mesh builder can resume.
  await control("convert").evaluate((button) => {
    button.click();
    window.referenceSpace.dispatchEvent(new Event("reset"));
  });
  await root.locator(":scope > output").filter({ hasText: "Scan conversion cancelled" }).waitFor();
  await settings();
  await control("scan").filter({ hasText: "Start room scan" }).waitFor();
  assert.equal(await scan.textContent(), "");
  assert.ok(await control("export").isHidden());
  await exit();
  await history("0 undo · 2 redo");

  // A handle is valid across sessions. This runtime relocalises its wall
  // outside the camera view, proving the fresh pose was actually applied.
  await enter();
  await control("light").filter({ hasText: "Waiting" }).waitFor();
  assert.equal(await control("shadow").getAttribute("aria-pressed"), "true");
  await page.evaluate(() => {
    window.missingLight = false;
  });
  await control("light").filter({ hasText: "On" }).waitFor();
  await control("actual").tap();
  await settings();
  assert.equal(await control("actual").getAttribute("aria-pressed"), "true");
  await anchors();
  assert.ok((await row())[1] > 0);
  await control("restore-anchor").tap();
  if (await root.locator("#xr-settings").isHidden()) await settings();
  await anchorState.filter({ hasText: "Tracking saved anchor" }).waitFor();
  assert.equal(await control("fit").getAttribute("aria-pressed"), "true");
  assert.deepEqual(await row(), [0, 0]);
  await control("forget-anchor").tap();
  await anchorState.filter({ hasText: "Saved anchor removed" }).waitFor();
  assert.ok(await control("restore-anchor").isHidden());
  await exit();

  // Without native anchors, reidentify the same two marks in the same order.
  await page.evaluate(() => {
    window.basicAR = true;
  });
  const marks = async (action, start, message) => {
    await page.evaluate((x) => {
      window.hitX = x;
    }, start);
    await control(action).tap();
    await root.getByText("Tap the first mark").waitFor();
    assert.ok(await target.isHidden(), "Alignment uses only the measured surface ring");
    await row();
    await page.touchscreen.tap(195, 422);
    await root.getByText("Tap the second mark").waitFor();
    await page.evaluate((x) => {
      window.hitX = x;
    }, start + 0.3);
    await row();
    await page.touchscreen.tap(195, 422);
    await root.getByText(message).waitFor();
  };
  await enter();
  assert.ok(await control("light").isHidden());
  await control("actual").tap();
  await settings();
  await control("place").tap();
  await ring.waitFor();
  await page.touchscreen.tap(195, 422);
  await placed.waitFor();
  await settings();
  await anchors();
  await anchorState.filter({ hasText: "Native anchors unavailable" }).waitFor();
  assert.ok(await control("save-anchor").isHidden());
  await marks("save-marks", 0, "Marks saved on this device");
  await exit();
  await enter();
  await anchors();
  assert.equal(await control("fit").getAttribute("aria-pressed"), "true");
  assert.ok((await row())[1] > 50);
  await marks("restore-marks", 2, "Aligned to marks");
  assert.equal(await control("actual").getAttribute("aria-pressed"), "true");
  assert.deepEqual(await row(), [0, 0]);
  await settings();
  await control("forget-marks").tap();
  assert.ok(await control("restore-marks").isHidden());
  await exit();

  // A false near-depth reading must not make a confirmed model vanish.
  // Confirm away from screen centre to check that the ring owns the pose.
  await page.evaluate(() => {
    window.hitX = 0;
    window.wall = true;
    window.wallMetres = 0.36;
    window.planeMM = 120;
  });
  await enter();
  await control("place").tap();
  await ring.waitFor();
  assert.ok(await centre());
  await page.touchscreen.tap(68, 550);
  await placed.filter({ hasText: "Placed on surface · Occlusion off" }).waitFor();
  assert.ok(await centre(), "A near depth error does not hide the confirmed model");
  await settings();
  await control("occlude").filter({ hasText: "Off" }).waitFor();
  await exit();

  // Sample below the clay silhouette. Neither the DOM target nor a few
  // antialiased pixels on the clay's edge should count as a contact shadow.
  const profile = () => page.evaluate(() => window.sample("profile"));
  const deskShadow = async () => {
    const column = await profile();
    const bottom = column.findLastIndex((a) => a > 240);
    assert.ok(bottom > 0, "Clay stays in view");
    return column.slice(bottom + 3).filter((a) => a > 6 && a < 160).length;
  };

  // The first solid ring previews depth-supported contact without committing.
  await page.evaluate(() => {
    window.desk = true;
    window.basicAR = false;
    window.noHits = true;
    window.missing = true;
    window.rejectSource = false;
  });
  await enter(false);
  await searching.waitFor();
  assert.equal(await deskShadow(), 0, "No shadow while searching");
  const floatingDesk = await profile();
  await page.evaluate(() => {
    window.noHits = false;
    window.missing = false;
  });
  await ready.waitFor();
  assert.ok((await deskShadow()) > 20, "The first solid ring previews the shadow before tapping");
  assert.equal(await control("occlude").getAttribute("aria-pressed"), "false");
  await page.evaluate(() => {
    window.missing = true;
  });
  assert.equal(await deskShadow(), 0, "A valid hit alone cannot leave a stale preview shadow");
  assert.ok(await ready.isVisible());
  await page.evaluate(() => {
    window.missing = false;
  });
  assert.ok((await deskShadow()) > 20, "The preview returns with depth");
  await settings();
  assert.ok(await target.isHidden());
  assert.equal(await deskShadow(), 0, "Dismissing the initial target clears the preview shadow");
  assert.deepEqual(await profile(), floatingDesk, "Settings restores the floating view");
  assert.equal(await page.evaluate(() => window.anchorRequests), 0, "Previewing never anchors");
  await root.locator("summary").filter({ hasText: "Depth tools" }).tap();
  await control("shadow").tap();
  await control("place").tap();
  await ring.waitFor();
  assert.equal(await deskShadow(), 0, "A manual placement preview respects Contact shadow off");
  await exit();

  await enter(false);
  await ready.waitFor();
  const beforePick = await colour();
  await page.touchscreen.tap(195, 290);
  await target.waitFor({ state: "hidden" });
  assert.match(await root.locator(":scope > output").textContent(), /Selected/);
  // Clear the temporary selection outline before comparing the clay pixels.
  await choose("Inspect");
  assert.equal(
    await colour(),
    beforePick,
    "Tapping the visible clay keeps its pose for inspection",
  );
  assert.equal(await deskShadow(), 0);
  assert.equal(await page.evaluate(() => window.anchorRequests), 0);
  await exit();

  // The occlusion buffer must not cut stripes across a sloping tabletop.
  await enter(false);
  await ready.waitFor();
  assert.ok(await centre());
  assert.ok((await deskShadow()) > 20, "A fresh session previews the shadow immediately");
  const previewDesk = await profile();
  assert.equal(await page.evaluate(() => window.anchorRequests), 0);
  await page.touchscreen.tap(195, 422);
  await placed.filter({ hasText: "Placed on surface" }).waitFor();
  // The shadow must already be present before Settings is opened.
  const shadowedDesk = await profile();
  assert.deepEqual(shadowedDesk, previewDesk, "The shadow and clay stay put when confirmed");
  assert.equal(
    await page.evaluate(() => window.anchorRequests),
    1,
    "Only the tap creates an anchor",
  );
  await settings();
  await control("light").filter({ hasText: "On" }).waitFor();
  await control("occlude").filter({ hasText: "On" }).waitFor();
  await root.locator("summary").filter({ hasText: "Depth tools" }).tap();
  assert.equal(await control("shadow").getAttribute("aria-pressed"), "true");
  await control("shadow").tap();
  const plainDesk = await profile();
  await control("shadow").tap();
  const edge = plainDesk.findLastIndex((a) => a > 240);
  assert.ok(edge > 0, "Clay is visible in the tilted view");
  const fade = shadowedDesk.slice(edge + 3);
  const peakOpacity = Math.max(...fade) / 255;
  console.log("Peak shadow opacity outside the clay", peakOpacity);
  assert.ok(peakOpacity > 0.1, "The default shadow is visible next to the clay");
  assert.ok(fade.filter((a) => a > 6).length > 20, "Visible shadow under the clay");
  assert.ok(
    fade.every((a, i) => !i || a <= fade[i - 1] + 2),
    "Soft falloff without stripes",
  );
  assert.ok(
    plainDesk.every((a, i) => a < 255 || shadowedDesk[i] === a),
    "Shadow stays behind the clay",
  );
  await control("occlude").tap();
  const withoutMask = (await profile()).slice(edge + 3);
  assert.deepEqual(fade, withoutMask, "No gaps from the low-res occlusion mask");
  console.log(
    "Tilted desk shadow, 48×48 noisy depth, visible rows:",
    fade.filter((a) => a > 6).length,
  );

  // Real one-finger drags on the clay must retain the desk beneath it.
  await control("occlude").tap();
  await control("occlude").filter({ hasText: "On" }).waitFor();
  await settings();
  const client = await page.context().newCDPSession(page);
  const touch = (type, ...points) =>
    client.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: points.map(([x, y], id) => ({ x, y, id })),
    });
  const beforeDrag = await colour();
  await touch("touchStart", [165, 320]);
  await touch("touchMove", [220, 320]);
  assert.ok((await deskShadow()) > 20, "Contact shadow survives a horizontal drag");
  await touch("touchMove", [240, 395]);
  await touch("touchEnd");
  assert.ok((await deskShadow()) > 20, "Shadow stays on the desk after tilting the clay");
  const afterDrag = await colour();
  assert.notEqual(afterDrag, beforeDrag, "The drag changed the rendered clay");
  // Measure opaque clay and the translucent shadow separately. A changing
  // shadow must not pass for a resize or a slide of the model itself.
  const footprint = () => page.evaluate(() => window.sample("footprint"));
  const beforePinch = await footprint();
  await touch("touchStart", [120, 375], [270, 375]);
  await touch("touchEnd");
  assert.deepEqual(await footprint(), beforePinch, "A two-finger tap leaves placement alone");

  await touch("touchStart", [120, 375], [270, 375]);
  await touch("touchMove", [143, 375], [247, 375]);
  assert.ok((await deskShadow()) > 20, "The shadow stays visible during the pinch");
  await touch("touchEnd");
  const resized = await footprint();
  assert.ok(resized.area < 0.75 * beforePinch.area, "Pinching shrinks the clay");
  assert.ok(Math.abs(resized.x - beforePinch.x) < 5, "A centred pinch keeps the clay in place");
  await touch("touchStart", [135, 375], [255, 375]);
  await touch("touchMove", [167, 375], [287, 375]);
  await touch("touchEnd");
  const moved = await footprint();
  assert.ok(moved.x > resized.x + 15, "The clay slides to the right");
  assert.ok(moved.shadowX > resized.shadowX + 10, "The shadow follows the slide");
  assert.ok(Math.abs(moved.area / resized.area - 1) < 0.05, "Sliding sideways preserves size");
  assert.ok((await deskShadow()) > 20, "The contact shadow remains after lifting both fingers");
  const movedColour = await colour();
  await settings();
  await control("occlude").filter({ hasText: "On" }).waitFor();
  await anchors();
  assert.ok(await control("save-anchor").isEnabled(), "Both gestures retain the native anchor");
  await page.evaluate(() => {
    window.anchorLost = true;
  });
  await anchorState.filter({ hasText: "Finding anchor" }).waitFor();
  await page.evaluate(() => {
    window.anchorLost = false;
  });
  await anchorState.filter({ hasText: "Anchored. Save" }).waitFor();
  const checkMoved = async () => {
    const current = await footprint();
    assert.ok(Math.abs(current.x - moved.x) < 2, "The new position survives");
    assert.ok(Math.abs(current.shadowX - moved.shadowX) < 2, "The shadow stays with the clay");
    assert.ok(Math.abs(current.area / moved.area - 1) < 0.02, "The pinched size survives");
  };
  await checkMoved();
  assert.equal(await colour(), movedColour, "Reacquiring the anchor preserves the rotation");
  await control("save-anchor").tap();
  await anchorState.filter({ hasText: "Tracking saved anchor" }).waitFor();
  await settings();
  await page.evaluate(() => {
    window.missing = true;
  });
  assert.equal(await deskShadow(), 0, "Rotated clay leaves no stale shadow when depth drops");
  await page.evaluate(() => {
    window.missing = false;
  });
  assert.ok((await deskShadow()) > 20, "The shadow returns with live depth");
  await checkMoved();
  await exit();

  await enter();
  await anchors();
  await control("restore-anchor").tap();
  if (await root.locator("#xr-settings").isHidden()) await settings();
  await anchorState.filter({ hasText: "Tracking saved anchor" }).waitFor();
  assert.ok((await deskShadow()) > 20, "A restored, rotated model still casts a shadow");
  await checkMoved();
  assert.equal(await colour(), movedColour, "A new session restores the saved angle");

  // Actual size locks scale, but sliding on the desk still works.
  await control("actual").tap();
  const actualDesk = await footprint();
  await touch("touchStart", [135, 375], [255, 375]);
  await touch("touchMove", [85, 375], [245, 375]);
  await touch("touchEnd");
  const slid = await footprint();
  assert.ok(slid.x < actualDesk.x - 15, "Actual size allows sliding");
  assert.ok(Math.abs(slid.area / actualDesk.area - 1) < 0.05, "Actual size ignores pinch scaling");
  assert.ok((await deskShadow()) > 10, "Actual size keeps the shadow");

  await settings();
  await anchorState.filter({ hasText: "Tracking saved anchor" }).waitFor();
  await control("forget-anchor").tap();
  await anchorState.filter({ hasText: "Saved anchor removed" }).waitFor();
  await exit();

  // The edge warning still works when the user turns both visual effects off.
  await enter(false);
  await ready.waitFor();
  await page.touchscreen.tap(195, 422);
  await placed.waitFor();
  await settings();
  await control("occlude").filter({ hasText: "On" }).tap();
  await root.locator("summary").filter({ hasText: "Depth tools" }).tap();
  await control("shadow").tap();
  await settings();
  await page.evaluate(() => {
    window.edgeDesk = true;
  });
  await touch("touchStart", [115, 375], [245, 375]);
  await touch("touchMove", [195, 375], [325, 375]);
  const warning = placement.filter({ hasText: "Past the table edge" });
  await warning.waitFor();
  const overEdge = await footprint();
  assert.ok(overEdge.x > 245, "The hint does not clamp the slide");
  await touch("touchMove", [115, 375], [245, 375]);
  await warning.waitFor({ state: "hidden" });
  await touch("touchEnd");
  await page.evaluate(() => {
    window.edgeDesk = false;
  });
  await client.detach();
  await exit();

  // Move a simulated lamp while keeping the desk, clay and phone still.
  // Settle for a fresh estimate on each side so no timing assumption is needed.
  const lamp = async (side) => {
    await page.evaluate((x) => {
      window.sideLight = x;
    }, side);
    await enter(false);
    await ready.waitFor();
    const state = await footprint();
    await exit();
    return state;
  };
  const fromLeft = await lamp(-1);
  const fromRight = await lamp(1);
  assert.ok(Math.abs(fromLeft.x - fromRight.x) < 2, "The lamp doesn't move the model");
  assert.ok(fromLeft.shadowX > fromRight.shadowX + 8, "The shadow falls away from the light");
  console.log(
    "Shadow centres with a lamp on the left and right",
    fromLeft.shadowX,
    fromRight.shadowX,
  );

  // Hold direct light constant and change only the reflection texture.
  await page.evaluate(() => {
    window.reflection = [0, 0, 0, 255];
  });
  await enter(false);
  await ready.waitFor();
  await page.waitForFunction(() => window.reflected === 0);
  await settings();
  await control("light").filter({ hasText: "On + reflections" }).waitFor();
  await settings();
  const dark = await colour();
  await page.evaluate(() => {
    window.reflection = [0, 0, 255, 255];
    window.changeReflection();
  });
  await page.waitForFunction(() => window.reflected === 255);
  const sky = await colour();
  assert.ok(sky > dark + 50, "Blue room reflections reach the rendered clay");
  // Lose the graphics context while a room reflection map is in use.
  await page.evaluate(() => {
    window.graphics = document
      .querySelector("#viewport > canvas")
      .getContext("webgl2")
      .getExtension("WEBGL_lose_context");
    window.graphics.loseContext();
  });
  await root.waitFor({ state: "hidden" });
  await page.locator(".graphics-interrupted").waitFor();
  await page.locator("body:not(.xr-blocked) #header-save:enabled").waitFor();
  assert.ok(await page.evaluate(() => window.newSources === window.cancelled));
  await page.evaluate(() => window.graphics.restoreContext());
  await page.locator(".graphics-interrupted").waitFor({ state: "detached" });
  await page.getByRole("button", { name: "Enter AR", exact: true }).waitFor();
  console.log("Interrupted AR and a lost graphics context both returned to the editor.");
  await page.evaluate(() => {
    window.reflection = null;
    window.sideLight = 0;
  });

  // A runtime may advertise hit tests but return no hits or reject the source.
  // In both cases a close real surface must not hide the floating fallback.
  for (const denied of [false, true]) {
    await page.evaluate((reject) => {
      window.desk = false;
      window.hitX = 0;
      window.hitFrames = 0;
      window.noHits = true;
      window.rejectSource = reject;
      // A patch with only 2×2 pixels cannot establish a depth surface.
      window.planeMM = 0;
    }, denied);
    await enter();
    await control("place").tap();
    if (denied) await page.waitForFunction(() => window.rejected);
    else await page.waitForFunction(() => window.hitFrames >= 2);
    await placement.filter({ hasText: /Tap to place in front/i }).waitFor();
    assert.ok(await centre(), "No-hit preview is visible through nearby depth");
    await page.touchscreen.tap(195, 422);
    await placed.waitFor();
    await page.evaluate(() => {
      window.noHits = false;
    });
    assert.ok(await centre(), "Floating placement stays visible after the tap");
    await settings();
    await control("occlude").filter({ hasText: "Off" }).waitFor();
    await exit();
  }

  await page.evaluate(() => {
    window.rejectSource = false;
    window.planeMM = 1200;
    window.noSurface = true;
    window.rejectProbe = true;
  });
  await enter(false);
  assert.ok(await placement.isHidden());
  assert.ok(await centre(), "The ordinary floating view works without hit testing");
  await page.touchscreen.tap(82, 565);
  assert.ok(await placed.isHidden());
  await settings();
  await control("light").filter({ hasText: "Retry" }).waitFor();
  assert.ok(await centre(), "A denied light probe leaves the clay visible");
  assert.ok(await root.locator("summary").filter({ hasText: "Anchors" }).isHidden());
  await root.locator("summary").filter({ hasText: "Depth tools" }).tap();
  assert.ok(await control("shadow").isHidden());
  assert.ok(await control("place").isHidden());
  assert.ok(await control("scan").isVisible());
  assert.ok(await control("collision").isVisible());
  assert.ok(await control("export").isHidden());
  await exit();
  await history("0 undo · 2 redo");
  assert.deepEqual(errors, []);
  console.log(
    "PASS phone AR, visible on entry, optional placement, close wall, tracking recovery, floating fallback, depth mask, size, snapping, distance, shadows through rotation, pinch and slide, collisions, PLY, reset, scan clay history, lighting, saved anchors and two-mark alignment.",
  );
} finally {
  await browser?.close();
  await server.close();
}
