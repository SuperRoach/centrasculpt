import {
  BufferAttribute,
  BufferGeometry,
  DynamicDrawUsage,
  Points,
  PointsMaterial,
  Vector3,
} from "three";
import type { DepthSample } from "./xr-depth-sample";

const capacity = 64_000;
const cellMetres = 0.04;
const side = 2048;
const origin = side / 2;
const sampleSide = 40;
const intervalMs = 100;

// A compact map from signed reference-space cells to consecutive point indices.
// Arithmetic packing preserves all 33 bits without truncating to int32.
function voxel({ x, y, z }: Vector3) {
  const i = Math.floor(x / cellMetres) + origin;
  const j = Math.floor(y / cellMetres) + origin;
  const k = Math.floor(z / cellMetres) + origin;
  if (!(i >= 0 && i < side && j >= 0 && j < side && k >= 0 && k < side)) return;
  return i + side * (j + side * k);
}

/** A temporary reference-space point cloud, independent of the project and its
 * presentation scale. No camera images or XR frame objects are retained. */
export class XRRoomScan {
  private readonly cells = new Map<number, number>();
  private readonly weights = new Uint8Array(capacity);
  private readonly coords = new Float32Array(3 * capacity);
  private readonly position = new BufferAttribute(this.coords, 3).setUsage(DynamicDrawUsage);
  private readonly point = new Vector3();
  private last = -Infinity;
  private phase = 0;
  private disposed = false;
  readonly points = new Points(
    new BufferGeometry().setAttribute("position", this.position),
    new PointsMaterial({
      color: 0xd4edb0,
      size: 3,
      sizeAttenuation: false,
      transparent: true,
      opacity: 0.66,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  constructor() {
    this.points.name = "AR room scan";
    this.points.geometry.setDrawRange(0, 0);
    this.points.frustumCulled = false;
    this.points.raycast = () => {};
  }
  get count() {
    return this.cells.size;
  }
  snapshot() {
    return this.coords.slice(0, 3 * this.count);
  }
  get full() {
    return this.count === capacity;
  }

  update(depth: DepthSample, nowMs: number) {
    if (this.disposed || this.full || !Number.isFinite(nowMs) || nowMs - this.last < intervalMs)
      return;
    const { width, height } = depth;
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) return;
    this.last = nowMs;
    // Stagger the samples over successive frames so a still phone can fill
    // gaps. Always sample at pixel centres on small depth buffers.
    const cols = Math.min(width, sampleSide);
    const rows = Math.min(height, sampleSide);
    const dx = (0.5 + this.phase * 0.618034) % 1;
    const dy = (0.5 + this.phase * 0.414214) % 1;
    this.phase++;
    let changed = false;
    for (let row = 0; row < rows && !this.full; row++) {
      const v = (Math.floor(((row + dy) * height) / rows) + 0.5) / height;
      for (let col = 0; col < cols && !this.full; col++) {
        const u = (Math.floor(((col + dx) * width) / cols) + 0.5) / width;
        // Limit far-depth noise and objects almost touching the lens. The
        // range is relative to the current view, even far from the XR origin.
        const metres = depth.meters(u, v);
        if (!(metres >= 0.15 && metres <= 8)) continue;
        if (!depth.worldPoint(u, v, this.point)) continue;
        const key = voxel(this.point);
        if (key === undefined) continue;
        let index = this.cells.get(key);
        if (index === undefined) {
          index = this.count;
          this.cells.set(key, index);
        }
        // Running centroid, with a capped weight to let later visits refine it.
        const weight = Math.min(32, this.weights[index] + 1);
        this.weights[index] = weight;
        const base = 3 * index;
        this.coords[base] += (this.point.x - this.coords[base]) / weight;
        this.coords[base + 1] += (this.point.y - this.coords[base + 1]) / weight;
        this.coords[base + 2] += (this.point.z - this.coords[base + 2]) / weight;
        changed = true;
      }
    }
    if (!changed) return;
    this.position.clearUpdateRanges();
    this.position.addUpdateRange(0, this.count * 3);
    this.position.needsUpdate = true;
    this.points.geometry.setDrawRange(0, this.count);
  }

  ply() {
    const lines = [
      "ply",
      "format ascii 1.0",
      "comment Pliant room scan in metres, XR reference space, Y up",
      `element vertex ${this.count}`,
      "property float x",
      "property float y",
      "property float z",
      "end_header",
    ];
    for (let i = 0; i < this.count * 3; i += 3) {
      lines.push(
        `${this.coords[i].toFixed(4)} ${this.coords[i + 1].toFixed(4)} ${this.coords[i + 2].toFixed(4)}`,
      );
    }
    return `${lines.join("\n")}\n`;
  }

  clear() {
    this.coords.fill(0, 0, this.count * 3);
    this.weights.fill(0, 0, this.count);
    this.cells.clear();
    this.points.geometry.setDrawRange(0, 0);
    this.phase = 0;
    this.last = -Infinity;
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.clear();
    this.points.removeFromParent();
    this.points.geometry.dispose();
    this.points.material.dispose();
  }
}
