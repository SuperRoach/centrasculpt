import {
  Color,
  DirectionalLight,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Scene,
  SphereGeometry,
  WebGLRenderer,
} from "three";
import { compareFaces } from "./vr-face.mjs";

const status = document.querySelector("#status");
const quick = new URLSearchParams(location.search).has("quick");
const batches = new URLSearchParams(location.search).has("batches");
const detail = new URLSearchParams(location.search).has("detail");
async function report(data) {
  const response = await fetch("/__vr_face", { method: "POST", body: JSON.stringify(data) });
  if (!response.ok) throw Error("Recording failed");
}
async function run(immersive) {
  for (const button of document.querySelectorAll("button")) button.disabled = true;
  let renderer, session, starter;
  try {
    status.textContent = "Opening session";
    const request =
      immersive &&
      navigator.xr.requestSession("immersive-vr", { optionalFeatures: ["local-floor"] });
    const scene = new Scene(),
      camera = new PerspectiveCamera(55, 4 / 3, 0.01, 10);
    camera.position.z = 2.2;
    const key = new DirectionalLight(0xffffff, 3);
    key.position.set(-3, 4, 6);
    scene.add(key, new HemisphereLight(0xffffff, 0x687267, 2.7));
    renderer = new WebGLRenderer({ antialias: true, alpha: true });
    renderer.setSize(640, 480);
    document.body.append(renderer.domElement);
    if (immersive) {
      scene.background = new Color(0x263647);
      starter = new Mesh(
        new SphereGeometry(0.19, 32, 16),
        new MeshStandardMaterial({ color: 0x96d5cf }),
      );
      starter.position.set(0, 0, -0.64);
      scene.add(starter);
      session = await request;
      status.textContent = "Preparing WebXR display";
      renderer.xr.enabled = true;
      renderer.xr.setReferenceSpaceType("local");
      renderer.xr.setFramebufferScaleFactor(0.8);
      renderer.xr.setFoveation(1);
      await renderer.xr.setSession(session);
      // The headset needs a submitted XR layer before a refresh change can finish.
      status.textContent = "Starting tracked frames";
      await new Promise((resolve, reject) => {
        let count = 0,
          requested = false;
        const timeout = setTimeout(() => reject(Error("No tracked 90 Hz frames")), 15000);
        renderer.setAnimationLoop((_, xr) => {
          if (!xr) return;
          renderer.render(scene, camera);
          if (!requested && session.frameRate !== 90) {
            requested = true;
            status.textContent = "Requesting 90 Hz from " + session.frameRate;
            session.updateTargetFrameRate(90).catch(reject);
          }
          const pose = xr.getViewerPose(renderer.xr.getReferenceSpace());
          if (
            session.frameRate === 90 &&
            session.visibilityState === "visible" &&
            pose &&
            !pose.emulatedPosition &&
            ++count >= 10
          ) {
            clearTimeout(timeout);
            resolve();
          }
        });
      });
      starter.removeFromParent();
      status.textContent = "Running at 90 Hz";
    }
    let next,
      ended = false,
      trackedFrames = 0;
    session?.addEventListener("end", () => {
      ended = true;
      next?.reject(Error("Session interrupted"));
    });
    renderer.setAnimationLoop((_, xr) => {
      if (!next) return;
      const { task, resolve, reject, group } = next;
      next = undefined;
      try {
        if (immersive) {
          const pose = xr?.getViewerPose(renderer.xr.getReferenceSpace());
          if (
            !pose ||
            pose.emulatedPosition ||
            session.visibilityState !== "visible" ||
            session.frameRate !== 90
          )
            throw Error("Tracking, visibility or refresh changed");
          trackedFrames++;
        }
        if (group.parent !== scene) scene.add(group);
        resolve(
          task(() => {
            // Keep scripted input in model units. Apply the viewing transform only for rendering.
            if (immersive) {
              group.scale.setScalar(0.25);
              group.position.set(0, 0, -0.64);
            }
            renderer.render(scene, camera);
            if (immersive) {
              group.scale.setScalar(1);
              group.position.set(0, 0, 0);
            }
            return renderer.info.render.calls;
          }),
        );
      } catch (error) {
        reject(error);
      }
    });
    const frame = (group, task) =>
      new Promise((resolve, reject) => {
        if (ended) reject(Error("Session interrupted"));
        else next = { group, task, resolve, reject };
      });
    await report({
      device: {
        userAgent: navigator.userAgent,
        immersive,
        rate: session?.frameRate,
        foveation: renderer.xr.getFoveation(),
        framebuffer: [renderer.domElement.width, renderer.domElement.height],
        gl: renderer.getContext().getParameter(WebGL2RenderingContext.VERSION),
      },
    });
    await compareFaces(
      frame,
      async (row) => {
        status.textContent = row.resolution + " " + row.variant + " pair " + row.pair;
        await report({ row: { ...row, trackedFrames } });
      },
      quick ? 1 : 3,
      quick ? [64] : undefined,
      detail,
      batches,
    );
    await report({ state: "complete" });
    status.textContent = "Complete";
  } catch (error) {
    status.textContent = String(error);
    await report({ state: "failed", error: String(error) });
  } finally {
    renderer?.setAnimationLoop(null);
    if (session) await session.end().catch(() => {});
    starter?.geometry.dispose();
    starter?.material.dispose();
    renderer?.dispose();
    document.body.dataset.done = "true";
  }
}
document.querySelector("#quest").onclick = () => run(true);
document.querySelector("#desktop").onclick = () => run(false);
