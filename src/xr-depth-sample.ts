import { Matrix4, type Vector3 } from "three";

/** Frame-local sampler in the same tracking space as the hit test results.
 * Coordinates are normalized to the visible view with (0,0) at top left. */
export type DepthSample = {
  width: number;
  height: number;
  meters(u: number, v: number): number;
  project(point: Vector3, out: Vector3): boolean;
  worldPoint(u: number, v: number, out: Vector3): boolean;
};

function visible(u: number, v: number) {
  return u >= 0 && v >= 0 && u <= 1 && v <= 1;
}

export class FrameDepth implements DepthSample {
  width = 0;
  height = 0;
  private readonly projection = new Matrix4();
  private readonly inverse = new Matrix4();
  private readonly world = new Matrix4();
  private readonly view = new Matrix4();
  private read?: (u: number, v: number) => number;

  clear() {
    this.read = undefined;
    this.width = this.height = 0;
  }
  start(view: XRView, width: number, height: number, read: (u: number, v: number) => number) {
    this.clear();
    this.projection.fromArray(view.projectionMatrix);
    this.world.fromArray(view.transform.matrix);
    if (
      !this.projection.elements.every(Number.isFinite) ||
      !this.world.elements.every(Number.isFinite) ||
      !this.projection.determinant() ||
      !this.world.determinant()
    )
      return false;
    this.width = width;
    this.height = height;
    this.inverse.copy(this.projection).invert();
    this.view.copy(this.world).invert();
    this.read = read;
    return true;
  }
  meters(u: number, v: number) {
    if (!this.read || !visible(u, v)) return 0;
    const m = this.read(u, v);
    return m > 0 && Number.isFinite(m) ? m : 0;
  }
  project(point: Vector3, out: Vector3) {
    if (!this.read) return false;
    out.copy(point).applyMatrix4(this.view);
    const depth = -out.z;
    if (!(depth > 0)) return false;
    out.applyMatrix4(this.projection);
    out.set((1 + out.x) / 2, (1 - out.y) / 2, depth);
    return visible(out.x, out.y);
  }
  worldPoint(u: number, v: number, out: Vector3) {
    const depth = this.meters(u, v);
    if (!depth) return false;
    // WebXR reports distance along the view axis. Scale the unprojected
    // ray by its Z component so off-centre rays land on the same plane.
    out.set(2 * u - 1, 1 - 2 * v, 0).applyMatrix4(this.inverse);
    if (!(out.z < 0)) return false;
    out.multiplyScalar(-depth / out.z).applyMatrix4(this.world);
    return Number.isFinite(out.lengthSq());
  }
}
