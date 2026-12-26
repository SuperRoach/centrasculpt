import {
  Box3,
  BufferAttribute,
  DoubleSide,
  DynamicDrawUsage,
  type Material,
  MathUtils,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  type Quaternion,
  Vector3,
} from "three";
import type { DepthSample } from "./xr-depth-sample";
import type { XRSceneRig } from "./xr-scene";

const supportTolerance = 0.025;
const gridLimit = 36;
const origin = new Vector3();

function draws(material: Material) {
  return material.visible && material.colorWrite && (!material.transparent || material.opacity > 0);
}

// The contact patch lives on the hit-test plane. Attenuate each vertex where
// the live depth disagrees, so the shadow trails off at a desk edge or a hand.
class SupportShadow {
  private readonly geometry = new PlaneGeometry(1, 1, 24, 24).rotateX(-Math.PI / 2);
  private readonly mesh = new Mesh(
    this.geometry,
    new MeshBasicMaterial({
      color: 0,
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
      forceSinglePass: true,
      toneMapped: false,
    }),
  );
  private readonly colour = new BufferAttribute(
    new Float32Array(this.geometry.attributes.position.count * 4),
    4,
  ).setUsage(DynamicDrawUsage);
  private readonly falloff = new Float32Array(this.colour.count);
  private readonly point = new Vector3();
  private readonly uv = new Vector3();
  constructor(rig: XRSceneRig) {
    this.geometry.setAttribute("color", this.colour);
    this.mesh.name = "AR contact shadow";
    this.mesh.raycast = () => {};
    this.mesh.renderOrder = -1000;
    this.mesh.visible = false;
    rig.trackingOrigin.add(this.mesh);
    const position = this.geometry.attributes.position;
    for (let i = 0; i < position.count; i++) {
      const r2 = 4 * (position.getX(i) ** 2 + position.getZ(i) ** 2);
      this.falloff[i] =
        (0.24 * Math.exp(-5 * r2) + 0.35 * Math.exp(-12 * r2)) *
        (1 - MathUtils.smoothstep(r2, 0.7, 1));
    }
  }
  hide() {
    this.mesh.visible = false;
  }
  update(depth: DepthSample, support: Matrix4, foot: Box3) {
    const { mesh, point, uv, colour } = this;
    const size = foot.getSize(point);
    const span = Math.max(size.x, size.z);
    if (!(span > 0)) return;
    mesh.scale.set(2.4 * Math.max(size.x, 0.15 * span), 1, 2.4 * Math.max(size.z, 0.15 * span));
    mesh.quaternion.setFromRotationMatrix(support);
    foot.getCenter(mesh.position).setY(0).applyMatrix4(support);
    mesh.updateMatrix();
    let visible = false;
    for (let i = 0; i < colour.count; i++) {
      point.fromBufferAttribute(this.geometry.attributes.position, i).applyMatrix4(mesh.matrix);
      let alpha = 0;
      if (this.falloff[i] && depth.project(point, uv)) {
        const measured = depth.meters(uv.x, uv.y);
        if (measured > 0) {
          const tolerance = MathUtils.clamp(0.015 * uv.z, 0.012, 0.04);
          alpha =
            this.falloff[i] *
            (1 - MathUtils.smoothstep(Math.abs(uv.z - measured), tolerance, 3 * tolerance));
        }
      }
      colour.setW(i, alpha);
      if (alpha > 0.005) visible = true;
    }
    colour.needsUpdate = true;
    mesh.visible = visible;
  }
  dispose() {
    this.mesh.removeFromParent();
    this.mesh.material.dispose();
    this.geometry.dispose();
  }
}

/** Session-only contact feedback. Compare measured points to visible mesh
 * bounds in the support frame, where positive Y always faces out of the surface. */
export class XRContacts {
  shadows = false;
  collisions = false;
  private shadow?: SupportShadow;
  private readonly toTracking = new Matrix4();
  private readonly toLocal = new Matrix4();
  private readonly localFromWorld = new Matrix4();
  private readonly matrix = new Matrix4();
  private readonly bounds = new Box3();
  private readonly foot = new Box3();
  private readonly boxes: Box3[] = [];
  private readonly bands = Array.from({ length: 16 }, () => [] as Box3[]);
  private count = 0;
  private readonly point = new Vector3();
  private readonly uv = new Vector3();
  private readonly hits = new Float32Array(gridLimit * gridLimit);
  constructor(private readonly rig: XRSceneRig) {}

  private collect() {
    const { trackingOrigin, turntable, sculptureRoot, camera } = this.rig;
    trackingOrigin.updateWorldMatrix(true, false);
    // Propagate changes through the manually managed turntable matrix.
    turntable.group.updateWorldMatrix(true, true, true);
    this.localFromWorld.copy(trackingOrigin.matrixWorld).invert().premultiply(this.toLocal);
    this.bounds.makeEmpty();
    this.foot.makeEmpty();
    this.count = 0;
    sculptureRoot.traverseVisible((object) => {
      if (!(object instanceof Mesh) || !object.layers.test(camera.layers)) return;
      const { geometry, material } = object;
      if (
        !(Array.isArray(material) ? material.some(draws) : draws(material)) ||
        !geometry.drawRange.count ||
        geometry.index?.count === 0
      )
        return;
      if (!geometry.boundingBox) geometry.computeBoundingBox();
      if (!geometry.boundingBox || geometry.boundingBox.isEmpty()) return;
      this.boxes[this.count] ??= new Box3();
      const box = this.boxes[this.count];
      box
        .copy(geometry.boundingBox)
        .applyMatrix4(this.matrix.multiplyMatrices(this.localFromWorld, object.matrixWorld));
      if (!Number.isFinite(box.min.lengthSq() + box.max.lengthSq())) return;
      this.count++;
      this.bounds.union(box);
      if (box.min.y <= supportTolerance && box.max.y >= -supportTolerance) this.foot.union(box);
    });
  }

  update(depth: DepthSample | undefined | null, surface?: Vector3, rotation?: Quaternion): boolean {
    this.clear();
    const shadow = this.shadows && !!surface;
    if (!depth || !(depth.width > 0 && depth.height > 0) || (!shadow && !this.collisions))
      return false;
    this.toTracking
      .makeRotationFromQuaternion(rotation ?? this.rig.workspaceRoot.quaternion)
      .setPosition(surface ?? origin);
    this.toLocal.copy(this.toTracking).invert();
    this.collect();
    if (!this.count) return false;
    if (shadow && !this.foot.isEmpty()) {
      this.shadow ??= new SupportShadow(this.rig);
      this.shadow.update(depth, this.toTracking, this.foot);
    }
    return this.collisions && this.intersects(depth, !!surface);
  }

  // Focus a bounded grid on the projected clay. If it straddles the viewport,
  // sample across the whole view. Use distinct pixels even in a rotated buffer.
  private intersects(depth: DepthSample, snapped: boolean) {
    const {
      bounds: { min, max },
      uv,
      point,
      hits,
    } = this;
    let left = 1,
      top = 1,
      right = 0,
      bottom = 0;
    for (let i = 0; i < 8; i++) {
      point
        .set(i & 1 ? max.x : min.x, i & 2 ? max.y : min.y, i & 4 ? max.z : min.z)
        .applyMatrix4(this.toTracking);
      if (!depth.project(point, uv)) {
        left = top = 0;
        right = bottom = 1;
        break;
      }
      left = Math.min(left, uv.x);
      top = Math.min(top, uv.y);
      right = Math.max(right, uv.x);
      bottom = Math.max(bottom, uv.y);
    }
    const shortSide = Math.min(depth.width, depth.height);
    const w = Math.min(gridLimit, Math.floor((right - left) * shortSide));
    const h = Math.min(gridLimit, Math.floor((bottom - top) * shortSide));
    if (w < 2 || h < 2) return false;
    // Large sculptures have many mesh chunks. Index them by height above
    // the support so a measured point only tests chunks at its own level.
    const factor = (this.bands.length - 1) / Math.max(1e-6, max.y - min.y);
    const band = (height: number) => Math.floor((height - min.y) * factor);
    for (const list of this.bands) list.length = 0;
    for (let i = 0; i < this.count; i++) {
      const box = this.boxes[i];
      const last = band(box.max.y);
      for (let j = band(box.min.y); j <= last; j++) this.bands[j].push(box);
    }
    for (let y = 0; y < h; y++) {
      const v = top + ((y + 0.5) * (bottom - top)) / h;
      for (let x = 0; x < w; x++) {
        const u = left + ((x + 0.5) * (right - left)) / w;
        const index = y * w + x;
        hits[index] = 0;
        if (!depth.worldPoint(u, v, point)) continue;
        point.applyMatrix4(this.toLocal);
        if ((snapped && point.y <= supportTolerance) || !this.bounds.containsPoint(point)) continue;
        // Reject samples in the empty gap between separate parts.
        for (const box of this.bands[band(point.y)]) {
          if (box.containsPoint(point)) {
            hits[index] = depth.meters(u, v);
            break;
          }
        }
        if (!x || !y || !hits[index]) continue;
        // A 2x2 neighbourhood at similar depths rejects isolated spikes.
        const a = hits[index],
          b = hits[index - 1],
          c = hits[index - w],
          d = hits[index - w - 1];
        const low = Math.min(a, b, c, d);
        if (low > 0 && Math.max(a, b, c, d) - low < 0.05) return true;
      }
    }
    return false;
  }
  clear() {
    this.shadow?.hide();
  }
  dispose() {
    this.shadow?.dispose();
    this.shadow = undefined;
    this.boxes.length = 0;
    for (const list of this.bands) list.length = 0;
    this.shadows = this.collisions = false;
  }
}
