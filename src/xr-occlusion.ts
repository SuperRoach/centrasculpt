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
  uniform highp sampler2D environmentDepth;
  uniform bool reduced;
  uniform vec2 toMetres;
  varying vec2 viewUV;
  varying vec2 clipZ;
  // Weight the four surrounding sensor samples, keeping an actual depth
  // instead of blending a hand with the wall behind it.
  float readDepth(ivec2 pixel){
    float m = dot(texelFetch(environmentDepth,pixel,0).rg,toMetres);
    return m>0.0 && !isinf(m) ? m : 0.0;
  }
  float maskDepth(vec2 p){
    ivec2 last = textureSize(environmentDepth,0)-1;
    vec2 coord = p*vec2(last+1);
    ivec2 cell = min(ivec2(coord),last);
    float m = readDepth(cell);
    if(reduced || m==0.0) return m;
    vec2 delta = coord-vec2(cell)-0.5;
    vec2 weight = 1.0-abs(delta);
    if(weight.x*weight.y>=0.5) return m;
    ivec2 nextCell = clamp(cell+ivec2(sign(delta)),ivec2(0),last);
    float a = readDepth(ivec2(nextCell.x,cell.y));
    float b = readDepth(ivec2(cell.x,nextCell.y));
    float c = readDepth(nextCell);
    if(min(a,min(b,c))==0.0) return m;
    // The nearest tap plus any other has at least half the weight.
    return clamp(m,min(a,min(b,c)),max(a,max(b,c)));
  }
  void main(){
    vec2 p = (depthFromView * vec4(viewUV,0.,1.)).xy;
    if(any(lessThan(p,vec2(0.))) || any(greaterThan(p,vec2(1.)))) discard;
    float metres = maskDepth(p);
    if(!(metres>0.0)) discard;
    // A little tolerance helps a placed part sit cleanly on a noisy tabletop.
    float depth = 0.5*(1.0 - clipZ.x + clipZ.y/(metres+${toleranceMetres}));
    if (!(depth>0.0 && depth<1.0)) discard;
    gl_FragDepth = depth;
    gl_FragColor = vec4(0.);
  }`;

function depthPlane(index: number) {
  const uniforms = {
    reduced: { value: false },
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
  function update(depth: XRCPUDepthInformation, format: XRDepthDataFormat, reduced: boolean) {
    const { width, height, rawValueToMeters: unit, data } = depth;
    const float = format === "float32";
    if (
      !(unit > 0 && Number.isFinite(unit)) ||
      !(Number.isInteger(width) && width > 0 && Number.isInteger(height) && height > 0) ||
      depth.normDepthBufferFromNormView.matrix.length !== 16 ||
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
    uniforms.reduced.value = reduced;
    uniforms.toMetres.value.set(float ? unit : 255 * unit, float ? 0 : 256 * 255 * unit);
    uniforms.depthFromView.value.fromArray(depth.normDepthBufferFromNormView.matrix);
    mesh.visible = true;
  }
  function readDepth(data: ArrayBufferView | null, pixel: number) {
    const raw =
      data instanceof Float32Array
        ? data[pixel]
        : data instanceof Uint8Array
          ? data[2 * pixel] + 256 * data[2 * pixel + 1]
          : 0;
    const value = raw * unitMetres;
    return Number.isFinite(value) && value > 0 ? value : 0;
  }
  // Scans and measurements keep the original sensor samples. Only touches
  // and placement clearance use the same corner filter as the depth pass.
  function meters(u: number, v: number, mask = false) {
    const texture = uniforms.environmentDepth.value;
    if (!texture) return 0;
    sample.set(u, v, 0).applyMatrix4(uniforms.depthFromView.value);
    const { x, y } = sample;
    if (!(x >= 0 && y >= 0 && x <= 1 && y <= 1)) return 0;
    const { width, height, data } = texture.image;
    const col = Math.min(width - 1, Math.floor(x * width));
    const row = Math.min(height - 1, Math.floor(y * height));
    const m = readDepth(data, col + row * width);
    if (!mask || uniforms.reduced.value || !m) return m;
    const dx = x * width - col - 0.5;
    const dy = y * height - row - 0.5;
    if ((1 - Math.abs(dx)) * (1 - Math.abs(dy)) >= 0.5) return m;
    const nextCol = col + Math.sign(dx);
    const nextRow = row + Math.sign(dy);
    if (nextCol < 0 || nextRow < 0 || nextCol >= width || nextRow >= height) return m;
    const a = readDepth(data, nextCol + row * width);
    const b = readDepth(data, col + nextRow * width);
    const c = readDepth(data, nextCol + nextRow * width);
    if (!a || !b || !c) return m;
    return Math.max(Math.min(a, b, c), Math.min(m, Math.max(a, b, c)));
  }
  return {
    mesh,
    update,
    meters,
    get image() {
      return uniforms.environmentDepth.value?.image;
    },
    // Pointer events run outside the XR frame. Sample the same CPU buffer
    // uploaded for the last render, with the same depth filter as the shader.
    covers(point: Vector3, camera: PerspectiveCamera) {
      const texture = uniforms.environmentDepth.value;
      if (!mesh.visible || !texture) return undefined;
      sample.copy(point).applyMatrix4(camera.matrixWorldInverse);
      const z = -sample.z;
      sample.applyMatrix4(camera.projectionMatrix);
      const metres = meters((1 + sample.x) / 2, (1 - sample.y) / 2, true);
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
  reduced = false;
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
  frame(frame: XRFrame, pose: XRViewerPose | null, checkingEdge = false) {
    this.frameDepth.clear();
    if (!this.supported) return;
    for (const p of this.planes) p.mesh.visible = false;
    const { session } = frame;
    const readMask = this.enabled || !this.group.visible;
    const sampleDepth = this.sampling || checkingEdge || !this.group.visible;
    if ((!readMask && !sampleDepth) || !pose || session.visibilityState !== "visible") return;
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
        plane.update(depth, format, this.reduced);
      }
      // The room tools are for the single phone view. They can read depth
      // while the occlusion pass is off, without hiding clay or blocking taps.
      const first = this.planes[0];
      if (
        count === 1 &&
        first?.mesh.visible &&
        sampleDepth &&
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
    this.reduced = false;
    this.frameDepth.clear();
    this.group.removeFromParent();
    for (const p of this.planes) p.dispose();
    this.planes = [];
    this.supported = false;
  }
}
