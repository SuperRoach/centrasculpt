import { AdaptiveDetail, detailTransferBytes } from "./adaptive-detail";
import { padded } from "./adaptive-transition";
import { DENSE_GROWTH_LIMITS } from "./dense-growth";
import type { IndependentLayers } from "./independent-layers";
import { sculptMask } from "./sculpt-mask";
import { sculptPaint } from "./sculpt-paint";
import type { Bounds } from "./sdf";
import { MAX_SDF_PAGES, SparseSDFVolume } from "./sparse-sdf";
import type { Vec3 } from "./transform";

// A companion to a saved coarse project. No changes to native projects,
// their recovery data or their interpretation by older editors.
const magic = 0x31445043; // CPD1
const header = 64,
  checksum = 32;
const maxBytes = header + MAX_SDF_PAGES * 512 * 4 + checksum;
const count = (box: Bounds) => box.min.reduce((n, x, a) => n * (box.max[a] - x + 1), 1);
function each(box: Bounds, f: (x: number, y: number, z: number) => void) {
  for (let z = box.min[2]; z <= box.max[2]; z++)
    for (let y = box.min[1]; y <= box.max[1]; y++)
      for (let x = box.min[0]; x <= box.max[0]; x++) f(x, y, z);
}
async function hash(bytes: Uint8Array<ArrayBuffer>) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
}
// Bind to the actual local samples rather than a changeable project name.
// The three-cell parent halo includes all exterior normal stencils.
async function identity(source: SparseSDFVolume, box: Bounds) {
  const dimensions = source.dimensions,
    region = padded(box, 3);
  for (let a = 0; a < 3; a++) {
    region.min[a] = Math.max(0, region.min[a]);
    region.max[a] = Math.min(dimensions[a] - 1, region.max[a]);
  }
  const bytes = new ArrayBuffer(64 + count(region) * 24);
  new Float64Array(bytes, 0, 8).set([
    source.extent,
    source.resolution,
    ...source.latticeMin,
    ...dimensions,
  ]);
  const data = new Float32Array(bytes, 64);
  const channels = [sculptMask(source), ...sculptPaint(source).channels];
  let i = 0;
  each(region, (x, y, z) => {
    const id = source.index(x, y, z);
    data[i++] = source.readVoxel(id);
    for (const channel of channels) data[i++] = channel.read(id);
  });
  return hash(new Uint8Array(bytes));
}
function check(length: number, spare: number) {
  // Include the temporary WebCrypto copy and the bounded parent fingerprint.
  if (
    length < header + checksum ||
    length % 4 ||
    length > maxBytes ||
    detailTransferBytes(length) > spare
  )
    throw Error("Invalid patch size or insufficient memory to transfer the patch.");
}
export async function saveDetail(patch: AdaptiveDetail) {
  if (patch.history.active) throw Error("Finish the stroke before saving.");
  const length = header + 4 * count(patch.inner) + checksum;
  check(length, patch.limit - patch.reservedBytes);
  const bytes = new Uint8Array(length);
  new Uint32Array(bytes.buffer, 0, 8).set([
    magic,
    patch.factor,
    ...patch.box.min,
    ...patch.box.max,
  ]);
  const values = new Float32Array(bytes.buffer, header, count(patch.inner));
  let i = 0;
  each(patch.inner, (x, y, z) => {
    values[i++] = patch.fine.readSample(x, y, z);
  });
  bytes.set(await identity(patch.source, patch.box), 32);
  bytes.set(await hash(bytes.subarray(0, -checksum)), length - checksum);
  return bytes.buffer;
}
export async function openDetail(editor: IndependentLayers, file: Blob, signal?: AbortSignal) {
  const volume = editor.active.volume;
  if (!(volume instanceof SparseSDFVolume)) throw Error("Select the matching sparse source.");
  const spare =
    Math.min(
      DENSE_GROWTH_LIMITS.maxTransientBytes,
      editor.growthLimits.maxTransientBytes ?? Infinity,
    ) -
    editor.trackedBytes -
    editor.composite.trackedBytes;
  check(file.size, spare);
  signal?.throwIfAborted();
  const buffer = await file.arrayBuffer(),
    bytes = new Uint8Array(buffer);
  const fields = new Uint32Array(buffer, 0, 8);
  const box = {
    min: Array.from(fields.slice(2, 5)) as Vec3,
    max: Array.from(fields.slice(5)) as Vec3,
  };
  const dims = volume.dimensions;
  if (
    fields[0] !== magic ||
    ![2, 4, 8, 16].includes(fields[1]) ||
    box.min.some(
      (n, a) => n < 1 || box.max[a] <= n || box.max[a] - n > 32 || box.max[a] > dims[a] - 2,
    ) ||
    !(await hash(bytes.subarray(0, -checksum))).every(
      (v, i) => v === bytes[buffer.byteLength - checksum + i],
    )
  )
    throw Error("Invalid or damaged detail patch.");
  if (
    !(await identity(volume, box)).every((v, i) => v === bytes[32 + i]) ||
    editor.active.volume !== volume
  )
    throw Error("Open the matching original clay layer first.");
  signal?.throwIfAborted();
  return AdaptiveDetail.create(editor, box, fields[1], {
    signal,
    values: new Float32Array(buffer, header, (buffer.byteLength - header - checksum) / 4),
  });
}
