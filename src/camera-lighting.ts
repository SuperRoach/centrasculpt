import {
  Box3,
  Color,
  DirectionalLight,
  DoubleSide,
  HemisphereLight,
  type Material,
  MathUtils,
  Matrix4,
  Mesh,
  type Object3D,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  Vector2,
  Vector3,
} from "three";
import type { XRSceneRig } from "./xr-scene";

// Camera view has no depth or gravity measurement. Use a shallow virtual
// tabletop in tracking space, independent of rotations applied to the clay.
const pitch = Math.PI / 18;
const toTable = new Matrix4().makeRotationX(-pitch);
const fromTable = new Matrix4().makeRotationX(pitch);
// Printed markers use the front-facing reference plane from cameraTransform.
const markerZ = -0.95;
const toMarker = new Matrix4().makeRotationX(-Math.PI / 2);
const sampleBudget = 8192;

function draws(material: Material) {
  return material.visible && material.colorWrite && (!material.transparent || material.opacity > 0);
}

function visible(object: Object3D, scene: Scene) {
  for (let node: Object3D | null = object; node; node = node.parent) {
    if (!node.visible) return false;
    if (node === scene) return true;
  }
  return false;
}

/** One translucent draw. A broad penumbra follows the visible footprint and
 * a shorter, darker lobe follows just the part actually touching the table. */
class ContactShadow {
  private readonly contact = new Vector2();
  private readonly radius = new Vector2();
  private readonly mesh = new Mesh(
    new PlaneGeometry(1, 1),
    new ShaderMaterial({
      uniforms: {
        contact: { value: this.contact },
        radius: { value: this.radius },
        marker: { value: false },
        strength: { value: 1 },
      },
      vertexShader: `
        varying vec2 p;
        uniform bool marker;
        void main() {
          p = vec2(position.x, -position.y) * 2.4;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
          // Clay can straddle the marker. Keep the plane's projection but
          // depth-test at the far plane so the shadow only darkens video.
          if (marker) gl_Position.z = gl_Position.w;
        }`,
      fragmentShader: `
        varying vec2 p;
        uniform vec2 contact;
        uniform vec2 radius;
        uniform bool marker;
        uniform float strength;
        void main() {
          vec2 soft = p - vec2(.10, marker ? .08 : -.08);
          vec2 tight = (p - contact) / radius;
          float a = .30 * exp(-4.4 * dot(soft, soft))
                  + .45 * exp(-1.5 * dot(tight, tight));
          a *= 1. - smoothstep(.92, 1.2, max(abs(p.x), abs(p.y)));
          gl_FragColor = vec4(0., 0., 0., a * strength);
        }`,
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
      forceSinglePass: true,
      toneMapped: false,
    }),
  );
  private readonly table = new Matrix4();
  private readonly matrix = new Matrix4();
  private readonly bounds = new Box3();
  private readonly foot = new Box3();
  private readonly point = new Vector3();
  private readonly samples = new Float32Array(sampleBudget * 3);
  private readonly meshes: Mesh[] = [];

  constructor() {
    this.mesh.name = "Camera contact shadow";
    this.mesh.raycast = () => {};
    this.mesh.renderOrder = -1000;
  }

  show(rig: XRSceneRig, marker: boolean) {
    const { sculptureRoot, trackingOrigin, camera } = rig;
    trackingOrigin.updateWorldMatrix(true, false);
    // The turntable has a manual local matrix. Propagate workspace movement
    // through it even when the turntable itself has not rotated this frame.
    rig.turntable.group.updateWorldMatrix(true, true, true);
    this.table
      .copy(trackingOrigin.matrixWorld)
      .invert()
      .premultiply(marker ? toMarker : toTable);
    let total = 0;
    sculptureRoot.traverseVisible((object) => {
      if (!(object instanceof Mesh) || !object.layers.test(camera.layers)) return;
      const { geometry, material } = object;
      if (!(Array.isArray(material) ? material.some(draws) : draws(material))) return;
      const count = geometry.attributes.position?.count;
      if (!count || !geometry.drawRange.count || geometry.index?.count === 0) return;
      total += count;
      this.meshes.push(object);
    });
    if (!total) return;

    // Sample actual vertices across the visible chunks, not the corners of a
    // rotated bounding box. The latter leaves a sphere floating when turned.
    const stride = Math.max(1, total / sampleBudget);
    const { bounds, foot, point, samples } = this;
    bounds.makeEmpty();
    let offset = 0;
    let cursor = 0;
    for (const mesh of this.meshes) {
      const positions = mesh.geometry.attributes.position;
      this.matrix.multiplyMatrices(this.table, mesh.matrixWorld);
      for (; cursor < positions.count && offset < samples.length; cursor += stride) {
        point.fromBufferAttribute(positions, Math.floor(cursor)).applyMatrix4(this.matrix);
        if (!Number.isFinite(point.x + point.y + point.z)) continue;
        bounds.expandByPoint(point);
        point.toArray(samples, offset);
        offset += 3;
      }
      cursor -= positions.count;
    }
    this.meshes.length = 0;
    if (bounds.isEmpty()) return;
    const size = bounds.getSize(point);
    const span = Math.max(size.x, size.y, size.z);
    if (!span) return;
    const width = Math.max(size.x, 0.28 * span);
    const depth = Math.max(size.z, 0.28 * span);
    const surface = marker ? markerZ : bounds.min.y;
    const nearest = MathUtils.clamp(surface, bounds.min.y, bounds.max.y);
    foot.makeEmpty();
    for (let i = 0; i < offset; i += 3)
      if (Math.abs(samples[i + 1] - nearest) <= 0.08 * span)
        foot.expandByPoint(point.fromArray(samples, i));
    // A low-poly mesh may cross the sheet without a vertex near the cut.
    if (foot.isEmpty()) foot.copy(bounds);
    const centre = bounds.getCenter(this.mesh.position);
    centre.y = surface;
    foot.getCenter(point);
    this.contact.set((point.x - centre.x) / width, (point.z - centre.z) / depth);
    foot.getSize(point);
    this.radius.set(0.16 + (0.4 * point.x) / width, 0.16 + (0.4 * point.z) / depth);
    if (marker) centre.set(centre.x, -centre.z, markerZ);
    else centre.applyMatrix4(fromTable);
    this.mesh.rotation.x = marker ? 0 : pitch - Math.PI / 2;
    this.mesh.material.uniforms.marker.value = marker;
    this.mesh.material.uniforms.strength.value = Math.exp(
      (-3 * Math.abs(surface - nearest)) / span,
    );
    this.mesh.scale.set(2.4 * width, 2.4 * depth, 1);
    trackingOrigin.add(this.mesh);
  }

  hide() {
    this.mesh.removeFromParent();
    this.meshes.length = 0;
  }

  dispose() {
    this.hide();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

type SavedLight = {
  light: DirectionalLight | HemisphereLight;
  color: Color;
  ground: Color;
  intensity: number;
};

/** Presentation only. No captured frame, shadow map or project setting is retained. */
export class CameraLighting {
  shadows = false;
  lighting = false;
  marker = false;
  private readonly scene?: Scene;
  private readonly lights: SavedLight[] = [];
  private readonly direction = new Vector3();
  private readonly target = new Vector3();
  private readonly tint = new Color();
  private exposure = 1;
  private balance = 0;
  private last?: number;
  private shadow?: ContactShadow;
  private disposed = false;

  constructor(private readonly rig: XRSceneRig) {
    const scene = rig.workspaceRoot.parent;
    if (!(scene instanceof Scene)) return;
    this.scene = scene;
    // LightRig can reparent the same key and fill when a preset changes.
    scene.traverse((light) => {
      if (light instanceof DirectionalLight || light instanceof HemisphereLight)
        this.lights.push({
          light,
          color: new Color(),
          ground: new Color(),
          intensity: 0,
        });
    });
  }

  sample(image: ImageData, time: number) {
    const { width, height, data } = image;
    if (!this.lighting || this.disposed || !width || !height || !Number.isFinite(time)) return;
    if (this.last !== undefined && this.last >= time) return;
    // Use the same visible crop as tracking. Average a small uniform grid,
    // ignoring transparent or missing samples. Retain only a few scalar estimates.
    let r = 0,
      g = 0,
      b = 0,
      weight = 0,
      moment = 0;
    const nx = Math.min(width, 48),
      ny = Math.min(height, 48);
    for (let j = 0; j < ny; j++) {
      const row = Math.floor(((j + 0.5) * height) / ny) * width;
      for (let i = 0; i < nx; i++) {
        const x = (i + 0.5) / nx;
        const k = (row + Math.floor(x * width)) * 4;
        if (!data[k + 3]) continue;
        r += data[k];
        g += data[k + 1];
        b += data[k + 2];
        moment += (2 * x - 1) * (0.21 * data[k] + 0.72 * data[k + 1] + 0.07 * data[k + 2]);
        weight += 255;
      }
    }
    if (!weight) return;
    r /= weight;
    g /= weight;
    b /= weight;
    const mean = (r + g + b) / 3;
    const luminance = 0.21 * r + 0.72 * g + 0.07 * b;
    const blend = this.last === undefined ? 1 : 1 - Math.exp(-(time - this.last) / 380);
    this.last = time;
    // Bound the cast of saturated objects and suppress chroma noise in the dark.
    const gain = (c: number) => MathUtils.clamp(1 + (c - mean) / Math.max(mean, 0.18), 0.62, 1.38);
    this.tint.r += (gain(r) - this.tint.r) * blend;
    this.tint.g += (gain(g) - this.tint.g) * blend;
    this.tint.b += (gain(b) - this.tint.b) * blend;
    this.exposure += (0.44 + 1.06 * luminance - this.exposure) * blend;
    const side = MathUtils.clamp((2 * moment) / (weight * Math.max(luminance, 0.12)), -0.48, 0.48);
    this.balance += (side - this.balance) * blend;
  }

  render(draw: () => void) {
    const scene = this.scene;
    const match = this.lighting && this.last !== undefined;
    if (
      this.disposed ||
      !scene ||
      !(this.shadows || match) ||
      !visible(this.rig.sculptureRoot, scene)
    )
      return draw();
    const environment = scene.environmentIntensity;
    let changed = 0;
    try {
      if (this.shadows) {
        this.shadow ??= new ContactShadow();
        this.shadow.show(this.rig, this.marker);
      }
      if (match) {
        scene.environmentIntensity *= this.exposure;
        for (const saved of this.lights) {
          const { light } = saved;
          saved.color.copy(light.color);
          saved.intensity = light.intensity;
          if (light instanceof HemisphereLight) saved.ground.copy(light.groundColor);
          changed++;
          if (
            !light.intensity ||
            !visible(light, scene) ||
            !light.layers.test(this.rig.camera.layers)
          )
            continue;
          light.color.multiply(this.tint);
          light.intensity *= this.exposure;
          if (light instanceof HemisphereLight) light.groundColor.multiply(this.tint);
          else {
            // Rebalance the existing directions, never move a saved light or its target.
            const dir = light
              .getWorldPosition(this.direction)
              .sub(light.target.getWorldPosition(this.target))
              .transformDirection(this.rig.camera.matrixWorldInverse);
            light.intensity *= 1 + this.balance * dir.x;
          }
        }
      }
      draw();
    } finally {
      for (let i = 0; i < changed; i++) {
        const { light, color, ground, intensity } = this.lights[i];
        light.color.copy(color);
        light.intensity = intensity;
        if (light instanceof HemisphereLight) light.groundColor.copy(ground);
      }
      if (match) scene.environmentIntensity = environment;
      this.shadow?.hide();
    }
  }

  reset() {
    this.last = undefined;
    this.tint.setRGB(1, 1, 1);
    this.exposure = 1;
    this.balance = 0;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.shadow?.dispose();
    this.shadow = undefined;
    this.reset();
  }
}
