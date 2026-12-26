import {
  CustomBlending,
  DataTexture,
  Group,
  LinearFilter,
  Mesh,
  OneMinusSrcAlphaFactor,
  type PerspectiveCamera,
  PlaneGeometry,
  RedFormat,
  ShaderMaterial,
  ZeroFactor,
} from "three";

export interface CameraPose {
  x: number;
  y: number;
  scale: number;
  angle: number;
}

// Match the centred object-fit: cover video, including portrait screens
// displaying a landscape stream. Only the visible pixels enter analysis.
export function cameraCrop(videoWidth: number, videoHeight: number, width: number, height: number) {
  const ratio = Math.min(videoWidth / width, videoHeight / height);
  const w = width * ratio,
    h = height * ratio;
  const factor = 320 / Math.max(width, height);
  return {
    x: (videoWidth - w) / 2,
    y: (videoHeight - h) / 2,
    w,
    h,
    width: 2 * Math.round((factor * width) / 2),
    height: 2 * Math.round((factor * height) / 2),
  };
}

// Apply a screen-space similarity to the real 3D camera projection. This keeps
// the raycaster, Move preview and clay in agreement even after manual pan/zoom.
// A single image patch gives neither metric scale nor a 6DoF camera pose.
export function followPatch(
  camera: PerspectiveCamera,
  pose: CameraPose | null,
  width: number,
  height: number,
) {
  camera.zoom = pose?.scale ?? 1;
  camera.rotation.z = pose?.angle ?? 0;
  camera.updateProjectionMatrix();
  if (!pose) return;
  const p = camera.projectionMatrix.elements;
  p[8] = 1 - (2 * pose.x) / width;
  p[9] = (2 * pose.y) / height - 1;
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
}

// Draw after the clay, removing premultiplied colour and alpha together.
// The browser composites the live video underneath, never a delayed still.
export class CameraMask {
  private readonly group = new Group();
  private readonly material = new ShaderMaterial({
    uniforms: { foreground: { value: null as DataTexture | null } },
    vertexShader: `
      varying vec2 frameUV;
      void main(){
        frameUV=vec2(uv.x,1.-uv.y);
        gl_Position=vec4(position.xy,0.,1.);
      }`,
    fragmentShader: `
      varying vec2 frameUV;
      uniform sampler2D foreground;
      void main(){
        float coverage = smoothstep(.34,.66,texture2D(foreground,frameUV).r);
        gl_FragColor=vec4(0.,0.,0.,coverage);
      }`,
    blending: CustomBlending,
    blendSrc: ZeroFactor,
    blendDst: OneMinusSrcAlphaFactor,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    toneMapped: false,
  });
  private readonly quad = new Mesh(new PlaneGeometry(2, 2), this.material);
  private texture?: DataTexture;
  private data = new Uint8Array();
  private people?: Uint8Array;
  private depth?: Uint8Array;
  private cutoff = 0;
  private motionTime?: number;
  constructor(parent: Group) {
    this.group.name = "Camera foreground";
    this.group.renderOrder = 1e8;
    this.group.visible = false;
    this.quad.frustumCulled = false;
    this.quad.raycast = () => {};
    this.group.add(this.quad);
    parent.add(this.group);
  }
  update(
    width: number,
    height: number,
    people?: Uint8Array,
    changes?: Uint8Array,
    sampleTime = 0,
    depth?: Uint8Array,
    cutoff = 70,
  ) {
    if (
      (!people && !changes && !depth) ||
      (depth && depth.length !== width * height) ||
      (people && people.length !== width * height) ||
      (changes && changes.length !== width * height)
    ) {
      this.group.visible = false;
      this.people = undefined;
      this.depth = undefined;
      return;
    }
    // The tracker reuses its buffer. The renderer may run several times
    // between samples, so only upload when a source actually changes.
    const motionTime = changes ? sampleTime : undefined;
    if (
      motionTime === this.motionTime &&
      people === this.people &&
      this.group.visible &&
      this.depth === depth &&
      this.cutoff === cutoff
    )
      return;
    if (
      !this.texture ||
      this.texture.image.width !== width ||
      this.texture.image.height !== height
    ) {
      this.texture?.dispose();
      this.data = new Uint8Array(width * height);
      const texture = new DataTexture(this.data, width, height, RedFormat);
      this.texture = texture;
      texture.minFilter = texture.magFilter = LinearFilter;
      this.material.uniforms.foreground.value = texture;
    }
    this.people = people;
    this.depth = depth;
    this.cutoff = cutoff;
    this.motionTime = motionTime;
    if (people && changes) {
      for (let i = 0; i < this.data.length; i++) this.data[i] = Math.max(people[i], changes[i]);
    } else if (people || changes) this.data.set((people ?? changes)!);
    else this.data.fill(0);
    if (depth) {
      const threshold = (255 * cutoff) / 100;
      for (let i = 0; i < this.data.length; i++)
        this.data[i] = Math.max(this.data[i], Math.min(255, 128 + 5 * (depth[i] - threshold)));
    }
    this.texture.needsUpdate = true;
    this.group.visible = true;
  }
  covers(u: number, v: number) {
    if (!this.texture || !this.group.visible || u < 0 || v < 0 || u > 1 || v > 1) return false;
    const { width, height } = this.texture.image;
    // Match the linearly filtered texture at its half-opacity threshold.
    const x = Math.max(0, Math.min(width - 1, u * width - 0.5)),
      y = Math.max(0, Math.min(height - 1, v * height - 0.5));
    const left = Math.floor(x),
      right = Math.min(left + 1, width - 1),
      top = Math.floor(y);
    const row = (i: number) =>
      this.data[i * width + left] * (1 - (x - left)) + this.data[i * width + right] * (x - left);
    const value = row(top) * (1 - (y - top)) + row(Math.min(top + 1, height - 1)) * (y - top);
    return value >= 127.5;
  }
  dispose() {
    this.group.removeFromParent();
    this.texture?.dispose();
    this.quad.geometry.dispose();
    this.material.dispose();
  }
}
