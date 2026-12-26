import {
  type Box3,
  DataTexture,
  LinearFilter,
  MathUtils,
  Matrix4,
  type Mesh,
  RedFormat,
  Vector3,
} from "three";
export type ShadowLight = { direction: Vector3; strength: number };
const side = 48;
const pixels = side * side;
// Two sliding box filters give a smooth falloff at a fixed cost regardless of radius.
function soften(field: Float32Array, scratch: Float32Array, radius: number) {
  const width = radius * 2 + 1;
  for (let pass = 0; pass < 2; pass++) {
    for (let row = 0; row < pixels; row += side) {
      let total = 0;
      for (let x = -radius; x < side; x++) {
        if (x + radius < side) total += field[row + x + radius];
        if (x > radius) total -= field[row + x - radius - 1];
        if (x >= 0) scratch[row + x] = total / width;
      }
    }
    for (let x = 0; x < side; x++) {
      let total = 0;
      for (let y = -radius; y < side; y++) {
        if (y + radius < side) total += scratch[x + (y + radius) * side];
        if (y > radius) total -= scratch[x + (y - radius - 1) * side];
        if (y >= 0) field[x + y * side] = total / width;
      }
    }
  }
}
// Never sum overlapping samples from densely tessellated clay.
function stamp(field: Float32Array, x: number, y: number, weight: number) {
  if (!(x >= 0 && x < side - 1 && y >= 0 && y < side - 1 && weight > 0)) return;
  const index = Math.floor(y) * side + Math.floor(x);
  const dx = x - Math.floor(x);
  const dy = y - Math.floor(y);
  const left = weight * Math.min(1, 2 * (1 - dx));
  const right = weight * Math.min(1, 2 * dx);
  const top = Math.min(1, 2 * (1 - dy));
  const bottom = Math.min(1, 2 * dy);
  field[index] = Math.max(field[index], left * top);
  field[index + 1] = Math.max(field[index + 1], right * top);
  field[index + side] = Math.max(field[index + side], left * bottom);
  field[index + side + 1] = Math.max(field[index + side + 1], right * bottom);
}
function triangles({ geometry }: Mesh) {
  const { index, drawRange, attributes } = geometry;
  if (!attributes.position) return 0;
  const available = (index?.count ?? attributes.position.count) - drawRange.start;
  return Math.max(0, Math.floor(Math.min(available, drawRange.count) / 3));
}
/** Single-channel, plane-local mask reused by the preview and placed model. */
export class ShadowShape {
  private readonly data = new Uint8Array(pixels);
  readonly texture = new DataTexture(this.data, side, side, RedFormat);
  private readonly foot = new Float32Array(pixels);
  private readonly soft = new Float32Array(pixels);
  private readonly cast = new Float32Array(pixels);
  private readonly scratch = new Float32Array(pixels);
  private readonly matrix = new Matrix4();
  private readonly light = new Vector3();
  private readonly a = new Vector3();
  private readonly b = new Vector3();
  private readonly c = new Vector3();
  private readonly p = new Vector3();
  constructor() {
    this.texture.magFilter = this.texture.minFilter = LinearFilter;
  }
  draw(
    objects: Mesh[],
    fromWorld: Matrix4,
    fromTracking: Matrix4,
    bounds: Box3,
    plane: Mesh,
    source: ShadowLight | undefined,
    reduced: boolean,
  ) {
    const { p, a, b, c, matrix, foot, soft, cast, scratch, light, data } = this;
    const size = bounds.getSize(p);
    const span = Math.max(size.x, size.z);
    if (!(span > 0)) return false;
    const width = Math.max(size.x, 0.24 * span);
    const depth = Math.max(size.z, 0.24 * span);
    const height = Math.max(0, bounds.max.y);
    // Project away from the light in the support frame. Clamp grazing angles.
    let strength = 0;
    if (
      source &&
      Number.isFinite(source.strength) &&
      Number.isFinite(source.direction.lengthSq())
    ) {
      light.copy(source.direction).transformDirection(fromTracking);
      strength = MathUtils.clamp(source.strength, 0, 1) * MathUtils.smoothstep(light.y, 0, 0.25);
    }
    if (!strength) light.set(0, 1, 0);
    const slope = -1 / Math.max(light.y, 0.45, height / (0.8 * span));
    const dx = light.x * slope;
    const dz = light.z * slope;
    const centre = bounds.getCenter(plane.position);
    centre.x += 0.5 * height * dx;
    centre.z += 0.5 * height * dz;
    centre.y = 0;
    plane.scale.set(2.4 * width + Math.abs(height * dx), 1, 2.4 * depth + Math.abs(height * dz));
    const sx = side / plane.scale.x;
    const sz = side / plane.scale.z;
    foot.fill(0);
    soft.fill(0);
    if (strength) cast.fill(0);
    // Fill broad faces even on a twelve-triangle box. On dense sculptures,
    // stride across all visible draw ranges with one budget for the frame.
    let count = 0;
    for (const object of objects) count += triangles(object);
    if (!count) return false;
    const budget = reduced ? 1536 : 6144;
    const n = Math.max(0, Math.floor((Math.sqrt(1 + (8 * budget) / count) - 3) / 2));
    const stride = Math.max(1, count / budget);
    let cursor = stride * 0.5;
    for (const object of objects) {
      const total = triangles(object);
      const {
        index,
        drawRange,
        attributes: { position },
      } = object.geometry;
      if (cursor < total) matrix.multiplyMatrices(fromWorld, object.matrixWorld);
      for (; cursor < total; cursor += stride) {
        const i = drawRange.start + Math.floor(cursor) * 3;
        a.fromBufferAttribute(position, index ? index.getX(i) : i).applyMatrix4(matrix);
        if (n) {
          b.fromBufferAttribute(position, index ? index.getX(i + 1) : i + 1)
            .applyMatrix4(matrix)
            .sub(a)
            .divideScalar(n);
          c.fromBufferAttribute(position, index ? index.getX(i + 2) : i + 2)
            .applyMatrix4(matrix)
            .sub(a)
            .divideScalar(n);
        }
        for (let j = 0; j <= n; j++) {
          p.copy(a);
          if (n) p.addScaledVector(b, j);
          for (let k = 0; k <= n - j; k++) {
            if (k) p.add(c);
            const x = (p.x - centre.x) * sx + (side - 1) * 0.5;
            const z = (p.z - centre.z) * sz + (side - 1) * 0.5;
            const h = Math.abs(p.y) / span;
            stamp(foot, x, z, 1 - MathUtils.smoothstep(h, 0.02, 0.14));
            stamp(soft, x, z, 1 - MathUtils.smoothstep(h, 0.04, 0.65));
            if (strength && p.y >= 0) stamp(cast, x + p.y * dx * sx, z + p.y * dz * sz, 1);
          }
        }
      }
      cursor -= total;
    }
    soften(foot, scratch, 1);
    soften(soft, scratch, 5);
    if (strength) soften(cast, scratch, 2);
    for (let i = 0; i < pixels; i++) {
      data[i] = Math.round(255 * (0.34 * foot[i] + 0.36 * soft[i] + 0.24 * strength * cast[i]));
    }
    this.texture.needsUpdate = true;
    return true;
  }
}
