import {
  Box3,
  BufferAttribute,
  CustomBlending,
  DoubleSide,
  DynamicDrawUsage,
  type Material,
  MathUtils,
  Matrix4,
  Mesh,
  OneFactor,
  OneMinusDstAlphaFactor,
  PlaneGeometry,
  type Quaternion,
  ShaderMaterial,
  Vector3,
} from "three";
import type { DepthSample } from "./xr-depth-sample";
import type { XRSceneRig } from "./xr-scene";
import { type ShadowLight, ShadowShape } from "./xr-shadow-shape";

const supportTolerance = 0.025;
const gridLimit = 36;
const origin = new Vector3();

function draws(material: Material) {
  return material.visible && material.colorWrite && (!material.transparent || material.opacity > 0);
}

function visibleClay(object: Mesh, rig: XRSceneRig) {
  const { material, geometry } = object;
  return (
    object.layers.test(rig.camera.layers) &&
    (Array.isArray(material) ? material.some(draws) : draws(material)) &&
    geometry.drawRange.count > 0 &&
    geometry.index?.count !== 0
  );
}

/** After a drag, move only along the support normal. A rotated bounding box
 * would lift a sphere off the desk, so use boxes to skip higher chunks and
 * measure the lowest drawn vertex in the remaining ones. */
export function settleRotation(rig: XRSceneRig, surface: Vector3, support: Quaternion) {
  const plane = new Matrix4().makeRotationFromQuaternion(support).setPosition(surface).invert();
  const matrix = new Matrix4();
  const box = new Box3();
  let lowest = Infinity;
  rig.sculptureRoot.traverseVisible((object) => {
    if (!(object instanceof Mesh) || !visibleClay(object, rig)) return;
    const { geometry } = object;
    const {
      index,
      drawRange,
      attributes: { position },
    } = geometry;
    if (!position) return;
    matrix.multiplyMatrices(plane, object.matrixWorld);
    if (geometry.boundingBox && box.copy(geometry.boundingBox).applyMatrix4(matrix).min.y >= lowest)
      return;
    const m = matrix.elements;
    const end = Math.min(index?.count ?? position.count, drawRange.start + drawRange.count);
    for (let i = drawRange.start; i < end; i++) {
      const j = index ? index.getX(i) : i;
      const y = m[1] * position.getX(j) + m[5] * position.getY(j) + m[9] * position.getZ(j) + m[13];
      if (y < lowest) lowest = y;
    }
  });
  if (!Number.isFinite(lowest)) return;
  const root = rig.workspaceRoot;
  root.position.addScaledVector(new Vector3(0, 1, 0).applyQuaternion(support), -lowest);
  root.updateWorldMatrix(true, true);
}

const shadowSegments = 24;
const shadowStride = shadowSegments + 1;

// A five-tap binomial filter in each direction suppresses depth stripes and
// isolated missing pixels. Two rows around the rim feather out to zero.
function blur(values: Float32Array, index: number, step: number) {
  return (
    (values[index - 2 * step] +
      4 * values[index - step] +
      6 * values[index] +
      4 * values[index + step] +
      values[index + 2 * step]) /
    16
  );
}

// Keep the shadow on the actual hit plane. The depth mask is sampled separately
// so a noisy table can't clip stripes out of the shadow in the depth buffer.
class SupportShadow {
  private readonly shape = new ShadowShape();
  private readonly geometry = new PlaneGeometry(1, 1, shadowSegments, shadowSegments).rotateX(
    -Math.PI / 2,
  );
  private readonly mesh = new Mesh(
    this.geometry,
    new ShaderMaterial({
      uniforms: { shadowShape: { value: this.shape.texture } },
      vertexShader: `
        attribute float support;
        varying float coverage;
        varying vec2 patchPosition;
        void main() {
          coverage = support;
          patchPosition = position.xz + .5;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
        }`,
      fragmentShader: `
        uniform sampler2D shadowShape;
        varying float coverage;
        varying vec2 patchPosition;
        void main() {
          float shade = texture2D(shadowShape, patchPosition).r;
          gl_FragColor = vec4(0., 0., 0., shade * smoothstep(.24, .76, coverage));
        }`,
      // Composite behind existing clay, including its antialiased outline.
      blending: CustomBlending,
      blendSrc: OneMinusDstAlphaFactor,
      blendDst: OneFactor,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      side: DoubleSide,
      forceSinglePass: true,
      toneMapped: false,
    }),
  );
  private readonly coverage = new BufferAttribute(
    new Float32Array(this.geometry.attributes.position.count),
    1,
  ).setUsage(DynamicDrawUsage);
  private readonly samples = new Float32Array(this.coverage.count);
  private readonly horizontal = new Float32Array(this.coverage.count);
  private readonly normal = new Vector3();
  private readonly point = new Vector3();
  private readonly uv = new Vector3();
  constructor(rig: XRSceneRig) {
    this.geometry.setAttribute("support", this.coverage);
    this.mesh.name = "AR contact shadow";
    this.mesh.raycast = () => {};
    this.mesh.renderOrder = -1000;
    this.mesh.visible = false;
    rig.trackingOrigin.add(this.mesh);
  }
  hide() {
    this.mesh.visible = false;
  }
  update(
    depth: DepthSample,
    support: Matrix4,
    toLocal: Matrix4,
    fromWorld: Matrix4,
    objects: Mesh[],
    bounds: Box3,
    light: ShadowLight | undefined,
    reduced: boolean,
  ) {
    const { mesh, point, uv, coverage, samples, horizontal, normal } = this;
    if (!this.shape.draw(objects, fromWorld, toLocal, bounds, mesh, light, reduced)) return;
    mesh.quaternion.setFromRotationMatrix(support);
    mesh.position.applyMatrix4(support);
    mesh.updateMatrix();
    normal.setFromMatrixColumn(support, 1);
    const offset = normal.dot(mesh.position);
    for (let i = 0; i < samples.length; i++) {
      // Sample a checkerboard at reduced quality to avoid skipping whole stripes.
      if (reduced && i & 1) continue;
      point.fromBufferAttribute(this.geometry.attributes.position, i).applyMatrix4(mesh.matrix);
      samples[i] = 0;
      if (depth.project(point, uv) && depth.worldPoint(uv.x, uv.y, point)) {
        // Measure height perpendicular to the plane. At a shallow angle
        // adjacent sensor rows can differ by several cm on a perfectly flat desk.
        const gap = Math.abs(normal.dot(point) - offset);
        const tolerance = MathUtils.clamp(0.018 * uv.z, 0.015, 0.035);
        samples[i] = 1 - MathUtils.smoothstep(gap, tolerance, 3 * tolerance);
      }
    }
    if (reduced) {
      for (let i = 1; i < samples.length; i += 2) {
        const col = i % shadowStride;
        samples[i] = !col
          ? samples[i + 1]
          : col === shadowSegments
            ? samples[i - 1]
            : (samples[i - 1] + samples[i + 1]) * 0.5;
      }
    }
    for (let row = 0; row < samples.length; row += shadowStride)
      for (let i = row + 2; i < row + shadowStride - 2; i++) horizontal[i] = blur(samples, i, 1);
    let visible = false;
    for (let i = 2 * shadowStride; i < samples.length - 2 * shadowStride; i++) {
      const weight = blur(horizontal, i, shadowStride);
      coverage.setX(i, weight);
      if (weight > 0.24) visible = true;
    }
    coverage.needsUpdate = true;
    mesh.visible = visible;
  }
  dispose() {
    this.mesh.removeFromParent();
    this.mesh.material.dispose();
    this.geometry.dispose();
    this.shape.texture.dispose();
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
  private readonly objects: Mesh[] = [];
  private readonly bands = Array.from({ length: 16 }, () => [] as Box3[]);
  private count = 0;
  private readonly point = new Vector3();
  private readonly uv = new Vector3();
  private readonly hits = new Float32Array(gridLimit * gridLimit);
  constructor(private readonly rig: XRSceneRig) {}

  private collect() {
    const { trackingOrigin, turntable, sculptureRoot } = this.rig;
    trackingOrigin.updateWorldMatrix(true, false);
    // Propagate changes through the manually managed turntable matrix.
    turntable.group.updateWorldMatrix(true, true, true);
    this.localFromWorld.copy(trackingOrigin.matrixWorld).invert().premultiply(this.toLocal);
    this.bounds.makeEmpty();
    this.foot.makeEmpty();
    this.count = 0;
    sculptureRoot.traverseVisible((object) => {
      if (!(object instanceof Mesh) || !visibleClay(object, this.rig)) return;
      const { geometry } = object;
      if (!geometry.boundingBox) geometry.computeBoundingBox();
      if (!geometry.boundingBox || geometry.boundingBox.isEmpty()) return;
      this.boxes[this.count] ??= new Box3();
      const box = this.boxes[this.count];
      box
        .copy(geometry.boundingBox)
        .applyMatrix4(this.matrix.multiplyMatrices(this.localFromWorld, object.matrixWorld));
      if (!Number.isFinite(box.min.lengthSq() + box.max.lengthSq())) return;
      this.count++;
      if (this.shadows) this.objects.push(object);
      this.bounds.union(box);
      if (box.min.y <= supportTolerance && box.max.y >= -supportTolerance) this.foot.union(box);
    });
  }

  update(
    depth: DepthSample | undefined | null,
    surface?: Vector3,
    rotation?: Quaternion,
    light?: ShadowLight,
    reduced = false,
  ): boolean {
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
      this.shadow.update(
        depth,
        this.toTracking,
        this.toLocal,
        this.localFromWorld,
        this.objects,
        this.bounds,
        light,
        reduced,
      );
    }
    this.objects.length = 0;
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
