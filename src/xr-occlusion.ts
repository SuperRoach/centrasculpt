import {
  DataTexture,
  FloatType,
  Group,
  Matrix4,
  Mesh,
  type PerspectiveCamera,
  PlaneGeometry,
  RedFormat,
  RGFormat,
  ShaderMaterial,
  UnsignedByteType,
  Vector2,
  Vector3,
} from "three";
import { type DepthSample, FrameDepth } from "./xr-depth-sample";

const toleranceMetres = 0.012;

// Depth from the XR runtime is measured along view -Z, in sensor units.
// Render first into depth only. The compositor still owns every real-world pixel.
const vertexShader = `
  varying vec2 viewUV;
  varying vec2 clipZ;
  void main(){
    viewUV = vec2(uv.x,1.0-uv.y);
    clipZ = vec2(projectionMatrix[2][2],projectionMatrix[3][2]);
    gl_Position = vec4(position.xy,0.,1.);
  }`;
const fragmentShader = `
  uniform mat4 depthFromView;
  uniform sampler2D environmentDepth;
  uniform vec2 toMetres;
  varying vec2 viewUV;
  varying vec2 clipZ;
  void main(){
    vec2 p = (depthFromView * vec4(viewUV,0.,1.)).xy;
    if(any(lessThan(p,vec2(0.))) || any(greaterThan(p,vec2(1.)))) discard;
    float metres = dot(texture2D(environmentDepth,p).rg,toMetres);
    if(!(metres>0.0)) discard;
    // A little tolerance helps a placed part sit cleanly on a noisy tabletop.
    float depth = 0.5*(1.0 - clipZ.x + clipZ.y/(metres+${toleranceMetres}));
    if (!(depth>0.0 && depth<1.0)) discard;
    gl_FragDepth = depth;
    gl_FragColor = vec4(0.);
  }`;

function depthPlane(index: number) {
  const uniforms = {
    depthFromView: { value: new Matrix4() },
    toMetres: { value: new Vector2() },
    environmentDepth: { value: null as DataTexture | null },
  };
  const mesh = new Mesh(
    new PlaneGeometry(2, 2),
    new ShaderMaterial({
      uniforms,
      vertexShader,
      fragmentShader,
      colorWrite: false,
      depthWrite: true,
      toneMapped: false,
    }),
  );
  mesh.name = "AR real-world depth";
  mesh.layers.set(index + 1);
  mesh.frustumCulled = false;
  mesh.raycast = () => {};
  mesh.visible = false;
  const sample = new Vector3();
  let unitMetres = 0;
  function update(depth: XRCPUDepthInformation, format: XRDepthDataFormat) {
    const { width, height, rawValueToMeters: unit, data } = depth;
    const float = format === "float32";
    if (
      !(unit > 0 && Number.isFinite(unit)) ||
      !(width > 0 && height > 0) ||
      !depth.normDepthBufferFromNormView.matrix.every(Number.isFinite) ||
      data.byteLength !== width * height * (float ? 4 : 2)
    )
      return;
    const buffer = float ? new Float32Array(data) : new Uint8Array(data);
    let texture = uniforms.environmentDepth.value;
    if (
      !texture ||
      texture.image.width !== width ||
      texture.image.height !== height ||
      float !== (texture.type === FloatType)
    ) {
      texture?.dispose();
      texture = new DataTexture(
        buffer,
        width,
        height,
        float ? RedFormat : RGFormat,
        float ? FloatType : UnsignedByteType,
      );
      uniforms.environmentDepth.value = texture;
    } else texture.image.data = buffer;
    texture.needsUpdate = true;
    unitMetres = unit;
    uniforms.toMetres.value.set(float ? unit : 255 * unit, float ? 0 : 256 * 255 * unit);
    uniforms.depthFromView.value.fromArray(depth.normDepthBufferFromNormView.matrix);
    mesh.visible = true;
  }
  function meters(u: number, v: number) {
    const texture = uniforms.environmentDepth.value;
    if (!texture) return 0;
    sample.set(u, v, 0).applyMatrix4(uniforms.depthFromView.value);
    const { x, y } = sample;
    if (!(x >= 0 && y >= 0 && x <= 1 && y <= 1)) return 0;
    const { width, height, data } = texture.image;
    const pixel =
      Math.min(width - 1, Math.floor(x * width)) +
      width * Math.min(height - 1, Math.floor(y * height));
    const raw =
      data instanceof Float32Array
        ? data[pixel]
        : data instanceof Uint8Array
          ? data[2 * pixel] + 256 * data[2 * pixel + 1]
          : 0;
    const value = raw * unitMetres;
    return Number.isFinite(value) && value > 0 ? value : 0;
  }
  return {
    mesh,
    update,
    meters,
    get image() {
      return uniforms.environmentDepth.value?.image;
    },
    // Pointer events run outside the XR frame. Sample the same CPU buffer
    // uploaded for the last render, with the shader's nearest filtering.
    covers(point: Vector3, camera: PerspectiveCamera) {
      const texture = uniforms.environmentDepth.value;
      if (!mesh.visible || !texture) return undefined;
      sample.copy(point).applyMatrix4(camera.matrixWorldInverse);
      const z = -sample.z;
      sample.applyMatrix4(camera.projectionMatrix);
      const metres = meters((1 + sample.x) / 2, (1 - sample.y) / 2);
      return metres > 0 ? z > metres + toleranceMetres : undefined;
    },
    dispose() {
      uniforms.environmentDepth.value?.dispose();
      mesh.material.dispose();
      mesh.geometry.dispose();
      mesh.removeFromParent();
    },
  };
}

export function cpuDepthAvailable(session: XRSession) {
  // Some runtimes throw on the getters unless the feature was granted.
  try {
    return session.depthUsage === "cpu-optimized" && !!session.depthDataFormat;
  } catch {
    return false;
  }
}

export class XROcclusion {
  private readonly frameDepth = new FrameDepth();
  sampling = false;
  get sample(): DepthSample | undefined {
    return this.frameDepth.width ? this.frameDepth : undefined;
  }
  private planes: ReturnType<typeof depthPlane>[] = [];
  private readonly group = new Group();
  enabled = true;
  supported = false;
  get active() {
    return !!this.planes[0]?.mesh.visible;
  }
  // Keep reading the real depth during placement so we can check the
  // intended location before making the mask visible again.
  set previewing(value: boolean) {
    this.group.visible = !value;
  }
  // An unknown depth should never block a touch. For automatic placement
  // require a measured clearance before letting the mask hide anything.
  clearAt(point: Vector3, camera: PerspectiveCamera) {
    return this.planes[0]?.covers(point, camera) === false;
  }
  covers(point: Vector3, camera: PerspectiveCamera) {
    return this.enabled && !!this.planes[0]?.covers(point, camera);
  }
  start(session: XRSession, parent: Group) {
    this.stop();
    this.supported = cpuDepthAvailable(session);
    if (!this.supported) return;
    this.enabled = true;
    this.group.renderOrder = -1e6;
    parent.add(this.group);
  }
  frame(frame: XRFrame, pose: XRViewerPose | null) {
    this.frameDepth.clear();
    if (!this.supported) return;
    for (const p of this.planes) p.mesh.visible = false;
    const { session } = frame;
    const readMask = this.enabled || !this.group.visible;
    if ((!readMask && !this.sampling) || !pose || session.visibilityState !== "visible") return;
    try {
      const format = session.depthDataFormat;
      if (session.depthActive === false || !format) return;
      const count = pose.views.length;
      if (count > 2 || !count) return;
      for (let i = 0; i < count; i++) {
        const depth = frame.getDepthInformation(pose.views[i]);
        if (!depth) break;
        let plane = this.planes[i];
        if (!plane) {
          plane = this.planes[i] = depthPlane(i);
          this.group.add(plane.mesh);
        }
        plane.update(depth, format);
      }
      // The room tools are for the single phone view. They can read depth
      // while the occlusion pass is off, without hiding clay or blocking taps.
      const first = this.planes[0];
      if (
        count === 1 &&
        first?.mesh.visible &&
        (this.sampling || !this.group.visible) &&
        first.image &&
        !pose.emulatedPosition
      )
        this.frameDepth.start(pose.views[0], first.image.width, first.image.height, first.meters);
      // Never occlude just one eye if a stereo frame is incomplete.
      if (readMask && (count === 1 || (first?.mesh.visible && this.planes[1]?.mesh.visible)))
        return;
    } catch {
      /* A missing or invalid depth frame should show the sculpture. */
    }
    for (const p of this.planes) p.mesh.visible = false;
  }
  stop() {
    this.previewing = false;
    this.sampling = false;
    this.frameDepth.clear();
    this.group.removeFromParent();
    for (const p of this.planes) p.dispose();
    this.planes = [];
    this.supported = false;
  }
}
