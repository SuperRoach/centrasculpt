import {
  AmbientLight,
  DirectionalLight,
  Euler,
  Group,
  HemisphereLight,
  LightProbe,
  Matrix3,
  Matrix4,
  Quaternion,
  Scene,
  SphericalHarmonics3,
  Vector3,
  WebGLCubeRenderTarget,
  type WebGLRenderer,
} from "three";
import type { XRSceneRig } from "./xr-scene";

// The installed WebXR types omit this optional module. Keep the additions
// local so runtimes without the feature don't have to implement it.
type Probe = { probeSpace?: XRSpace } & Partial<
  Pick<EventTarget, "addEventListener" | "removeEventListener">
>;
type LightingSession = XRSession & { requestLightProbe?(): Promise<Probe> };
type Estimate = {
  sphericalHarmonicsCoefficients: Float32Array;
  primaryLightDirection: DOMPointReadOnly;
  primaryLightIntensity: DOMPointReadOnly;
};
type LightingFrame = XRFrame & { getLightEstimate?(probe: Probe): Estimate | null };
const staleMs = 450;

class RoomEstimate {
  readonly ambient = new SphericalHarmonics3();
  readonly rgb = new Vector3();
  readonly direction = new Vector3();
  private readonly basis = new Matrix4();
  private readonly rotation = new Matrix3();
  private readonly transpose = new Matrix3();
  private readonly tensor = new Matrix3();
  private readonly axis = new Vector3();

  read(estimate: Estimate, orientation: Quaternion) {
    const {
      primaryLightIntensity: rgb,
      primaryLightDirection: direction,
      sphericalHarmonicsCoefficients: terms,
    } = estimate;
    if (
      !Number.isFinite(Math.hypot(rgb.x, rgb.y, rgb.z)) ||
      Math.min(rgb.x, rgb.y, rgb.z) < 0 ||
      terms.length !== 27 ||
      !terms.every(Number.isFinite) ||
      Math.min(terms[0], terms[1], terms[2]) < 0
    )
      return false;
    const peak = Math.max(rgb.x, rgb.y, rgb.z);
    const sky = Math.max(terms[0], terms[1], terms[2]);
    if (!peak && !sky) return false;
    this.rgb.copy(rgb);
    // Compress bright sources without changing their colour balance.
    if (peak > 1) this.rgb.multiplyScalar((1 + 2.5 * (1 - 1 / peak)) / peak);
    this.direction.copy(direction);
    if (peak) {
      const length = this.direction.length();
      if (!Number.isFinite(length) || length < 1e-6) return false;
      this.direction.normalize().applyQuaternion(orientation);
    }
    if (!sky) {
      this.ambient.zero();
      return true;
    }
    let magnitude = 0;
    for (const term of terms) magnitude = Math.max(magnitude, Math.abs(term));
    this.ambient.fromArray(terms).scale(Math.min(1, 2.4 / magnitude));
    this.rotate(orientation);
    return true;
  }

  // Three evaluates spherical harmonics in world space. Rotate the three
  // first-order terms as a vector and the five second-order terms as a
  // symmetric traceless quadratic form. The constant term is invariant.
  private rotate(q: Quaternion) {
    if (q.x === 0 && q.y === 0 && q.z === 0) return;
    this.rotation.setFromMatrix4(this.basis.makeRotationFromQuaternion(q));
    this.transpose.copy(this.rotation).transpose();
    const [, y, z, x, xy, yz, zz, xz, xx] = this.ambient.coefficients;
    for (const channel of ["x", "y", "z"] as const) {
      this.axis.set(x[channel], y[channel], z[channel]).applyMatrix3(this.rotation);
      x[channel] = this.axis.x;
      y[channel] = this.axis.y;
      z[channel] = this.axis.z;
      const a = zz[channel] / Math.sqrt(3),
        b = xx[channel];
      this.tensor.set(
        b - a,
        xy[channel],
        xz[channel],
        xy[channel],
        -b - a,
        yz[channel],
        xz[channel],
        yz[channel],
        2 * a,
      );
      const m = this.tensor.premultiply(this.rotation).multiply(this.transpose).elements;
      xy[channel] = m[1];
      yz[channel] = m[5];
      zz[channel] = (m[8] * Math.sqrt(3)) / 2;
      xz[channel] = m[2];
      xx[channel] = (m[0] - m[4]) / 2;
    }
  }
}

type ReflectionBinding = {
  getReflectionCubeMap?(probe: Probe): WebGLTexture | null;
};

/** Use the runtime's optional reflection map only during an AR draw. Its
 * texture stays on the GPU. Three filters a small copy for rough materials. */
class RoomReflections {
  private probe?: Probe;
  private binding?: ReflectionBinding;
  private target?: WebGLCubeRenderTarget;
  private changed = false;
  private last = -Infinity;
  private readonly dirty = () => {
    this.changed = true;
  };

  constructor(private readonly renderer?: WebGLRenderer) {}

  start(probe: Probe) {
    if (!this.renderer || !probe.addEventListener || !probe.removeEventListener) return;
    try {
      const binding = this.renderer.xr.getBinding() as ReflectionBinding | null;
      if (!binding?.getReflectionCubeMap) return;
      this.binding = binding;
      this.probe = probe;
      probe.addEventListener("reflectionchange", this.dirty);
      this.dirty();
    } catch {
      this.stop();
    }
  }

  update(now: number) {
    if (!this.renderer || !this.probe || !this.changed || now - this.last < 1000) return;
    this.changed = false;
    this.last = now;
    try {
      const texture = this.binding?.getReflectionCubeMap?.(this.probe);
      if (!texture) {
        this.release();
        return;
      }
      // Use the same external-texture binding as Three's XREstimatedLight.
      // Three creates its filtered map on first use and owns its disposal.
      const refresh = !!this.target;
      this.target ??= new WebGLCubeRenderTarget(32);
      const cube = this.target.texture;
      const properties = this.renderer.properties.get(cube) as { __webglTexture?: WebGLTexture };
      properties.__webglTexture = texture;
      if (refresh) cube.needsPMREMUpdate = true;
    } catch {
      // Optional reflections must never disable the ordinary light estimate.
      this.stop();
    }
  }

  get texture() {
    return this.target?.texture;
  }

  private release() {
    if (!this.target) return;
    const { texture } = this.target;
    this.renderer?.properties.remove(texture);
    texture.dispose();
    this.target.dispose();
    this.target = undefined;
  }

  suspend() {
    this.release();
    this.last = -Infinity;
    this.changed = !!this.probe;
  }

  stop() {
    this.probe?.removeEventListener?.("reflectionchange", this.dirty);
    this.binding = this.probe = undefined;
    this.suspend();
  }
}

/** The room light and reflections never change saved project settings. */
export class XRRoomLight {
  private readonly scene?: Scene;
  private readonly reflections: RoomReflections;
  private readonly studioRotation = new Euler();
  private readonly cast = { direction: new Vector3(), strength: 0 };
  private readonly studio: {
    light: DirectionalLight | HemisphereLight | AmbientLight;
    intensity: number;
  }[] = [];
  private readonly group = new Group();
  private readonly sky = new LightProbe();
  private readonly key = new DirectionalLight();
  private readonly estimate = new RoomEstimate();
  private readonly colour = new Vector3();
  private readonly orientation = new Quaternion();
  private readonly probeOrientation = new Quaternion();
  private readonly delta = new Quaternion();
  private readonly step = new Quaternion();
  private session?: LightingSession;
  private probe?: Probe;
  private generation = 0;
  private requested = false;
  private failed = false;
  private last?: number;

  constructor(rig: XRSceneRig, renderer?: WebGLRenderer) {
    this.reflections = new RoomReflections(renderer);
    const scene = rig.trackingOrigin.parent;
    if (scene instanceof Scene) this.scene = scene;
    this.group.name = "AR room lighting";
    this.group.add(this.key, this.key.target, this.sky);
  }
  get shadowLight() {
    if (this.last === undefined || !(this.key.intensity > 0)) return undefined;
    this.cast.direction.copy(this.key.position);
    const sky = this.sky.sh.coefficients[0];
    this.cast.strength =
      this.key.intensity / (this.key.intensity + Math.max(0.4, sky.x, sky.y, sky.z));
    return this.cast;
  }
  get supported() {
    return !!this.session;
  }
  get enabled() {
    return this.requested;
  }
  get status() {
    if (!this.supported) return "Unavailable";
    if (this.failed) return "Retry";
    if (!this.enabled) return "Off";
    if (this.last === undefined) return "Waiting";
    return this.reflections.texture ? "On + reflections" : "On";
  }
  async start(session: LightingSession) {
    this.stop();
    if (
      !this.scene ||
      typeof session.requestLightProbe !== "function" ||
      (session.enabledFeatures && !session.enabledFeatures.includes("light-estimation"))
    )
      return;
    this.session = session;
    this.scene.traverse((light) => {
      if (
        light instanceof DirectionalLight ||
        light instanceof HemisphereLight ||
        light instanceof AmbientLight
      )
        this.studio.push({ light, intensity: 0 });
    });
    return this.request();
  }
  private reset(failed = false) {
    this.generation++;
    this.requested = false;
    this.failed = failed;
    this.probe = undefined;
    this.reflections.stop();
    this.suspend();
  }
  async toggle() {
    if (this.requested) return this.reset();
    return this.request();
  }
  private async request() {
    const session = this.session;
    if (!session?.requestLightProbe) return;
    this.failed = false;
    this.requested = true;
    const generation = ++this.generation;
    try {
      const probe = await session.requestLightProbe();
      if (generation !== this.generation) return;
      if (!probe) return this.reset(true);
      this.probe = probe;
      this.reflections.start(probe);
    } catch {
      if (generation === this.generation) this.reset(true);
    }
  }
  suspend() {
    this.reflections.suspend();
    this.last = undefined;
  }
  stop() {
    this.reset();
    this.session = undefined;
    this.studio.length = 0;
    this.group.removeFromParent();
  }
  update(
    frame: LightingFrame,
    reference: XRReferenceSpace | null,
    tracked: boolean,
    now = performance.now(),
  ) {
    if (!this.probe || frame.session !== this.session) return;
    if (
      !tracked ||
      !reference ||
      frame.session.visibilityState !== "visible" ||
      !Number.isFinite(now)
    )
      return this.suspend();
    // Discard stale lighting if no fresh estimate arrives. A slow first shader
    // compile can span the timeout even though the next frame is valid.
    const stale = this.last !== undefined && (now - this.last > staleMs || now < this.last);
    try {
      if (!frame.getLightEstimate) return this.reset(true);
      const estimate = frame.getLightEstimate(this.probe);
      if (!estimate) return;
      this.probeOrientation.identity();
      const space = this.probe.probeSpace;
      if (space) {
        const pose = frame.getPose(space, reference);
        if (!pose) return;
        this.probeOrientation.copy(pose.transform.orientation);
        const length = this.probeOrientation.length();
        if (!Number.isFinite(length) || length < 1e-6) return;
        this.probeOrientation.normalize();
      }
      if (!this.estimate.read(estimate, this.probeOrientation)) return;
      // Keep the previous reflection aligned until the complete reading is valid.
      this.orientation.copy(this.probeOrientation);
      const blend = stale || this.last === undefined ? 1 : 1 - Math.exp(-(now - this.last) / 220);
      this.last = now;
      this.reflections.update(now);
      this.sky.sh.lerp(this.estimate.ambient, blend);
      const { rgb, direction } = this.estimate;
      if (rgb.lengthSq() > 0) {
        this.delta.setFromUnitVectors(this.key.position, direction);
        this.step.identity().slerp(this.delta, blend);
        this.key.position.applyQuaternion(this.step).normalize();
      }
      this.colour.lerp(rgb, blend);
      this.key.intensity = Math.max(this.colour.x, this.colour.y, this.colour.z);
      if (this.key.intensity > 0)
        this.key.color.setRGB(
          this.colour.x / this.key.intensity,
          this.colour.y / this.key.intensity,
          this.colour.z / this.key.intensity,
        );
    } catch {
      // Some runtimes throw when tracking is interrupted.
      this.suspend();
    } finally {
      if (stale && this.last !== now) this.suspend();
    }
  }
  render(draw: () => void) {
    const scene = this.scene;
    if (!scene || this.last === undefined || this.group.parent) return draw();
    const environment = scene.environmentIntensity;
    const original = scene.environment;
    const reflection = this.reflections.texture;
    this.studioRotation.copy(scene.environmentRotation);
    try {
      // Leave a little fill for dark rooms and materials with weak indirect lighting.
      for (const saved of this.studio) {
        saved.intensity = saved.light.intensity;
        saved.light.intensity *= 0.28;
      }
      if (reflection) {
        scene.environment = reflection;
        scene.environmentRotation.setFromQuaternion(this.orientation);
        scene.environmentIntensity *= original ? 0.8 : 0.24;
      } else scene.environmentIntensity *= 0.4;
      scene.add(this.group);
      draw();
    } finally {
      this.group.removeFromParent();
      for (const saved of this.studio) saved.light.intensity = saved.intensity;
      scene.environment = original;
      scene.environmentRotation.copy(this.studioRotation);
      scene.environmentIntensity = environment;
    }
  }
}
