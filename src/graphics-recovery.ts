import { WebGLRenderer } from "three";
import "./graphics-recovery.css";

// Android can still be releasing XR's graphics resources as a discarded tab
// starts again. Keep the loading screen until there is a usable 3D context.
function tryRenderer(antialias: boolean) {
  try {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("webgl2", { alpha: true, antialias });
    if (!context || context.isContextLost()) return;
    const renderer = new WebGLRenderer({ canvas, context, antialias, alpha: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, antialias ? 2 : 1));
    if (!context.isContextLost()) return renderer;
    renderer.dispose();
  } catch (error) {
    console.warn("Could not start 3D graphics", error);
  }
}

export async function startGraphics(): Promise<WebGLRenderer> {
  const start = document.querySelector<HTMLElement>(".pliant-start")!;
  const message = start.querySelector("span")!;
  const retry = document.createElement("button");
  retry.type = "button";
  retry.textContent = "Try again";
  for (;;) {
    message.textContent = "Loading Pliant…";
    const renderer = tryRenderer(true);
    if (renderer) return renderer;
    message.textContent = "Waiting for 3D graphics…";
    await new Promise((resolve) => setTimeout(resolve, 600));
    const lighter = tryRenderer(false);
    if (lighter) return lighter;
    message.textContent =
      "Pliant couldn’t start 3D graphics. Close other games or camera apps, then try again. Keep this tab open.";
    start.append(retry);
    retry.focus({ preventScroll: true });
    await new Promise<void>((resolve) =>
      retry.addEventListener("click", () => resolve(), { once: true }),
    );
    retry.remove();
  }
}
