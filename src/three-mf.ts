import { Zip, ZipDeflate, ZipPassThrough } from "fflate";
import { MAX_PROJECT_LAYERS, MAX_PROJECT_TRIANGLES } from "./project-format";

export type ThreeMFPart = {
  name: string;
  /** Validated, closed binary STL in millimetres. */
  data: ArrayBuffer;
  /** 3MF row-vector matrix, three columns with translation in the last row. */
  transform: readonly number[];
};

const xml = '<?xml version="1.0" encoding="UTF-8"?>';
const modelPath = "3D/3dmodel.model";
const contentTypes = `${xml}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>
</Types>`;
const relationships = `${xml}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Target="/${modelPath}" Id="rel-1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>`;

function attribute(name: string) {
  return name
    .replace(/[^\t\n\r\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, "�")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;")
    .replaceAll("\t", "&#9;")
    .replaceAll("\n", "&#10;")
    .replaceAll("\r", "&#13;");
}

// Placement must preserve dimensions and triangle winding.
function rigid(transform: readonly number[]) {
  if (transform.length !== 12 || !Array.from(transform).every(Number.isFinite)) return false;
  const [a, b, c, d, e, f, g, h, i] = transform;
  return (
    Math.abs(a * a + b * b + c * c - 1) < 1e-6 &&
    Math.abs(d * d + e * e + f * f - 1) < 1e-6 &&
    Math.abs(a * d + b * e + c * f) < 1e-6 &&
    Math.hypot(b * f - c * e - g, c * d - a * f - h, a * e - b * d - i) < 1e-6
  );
}

const offset = (corner: number) => 96 + Math.floor(corner / 3) * 50 + (corner % 3) * 12;

/** Group exact Float32 coordinates with stable radix passes directly on the
 * STL records. The spare array becomes the index buffer in original face
 * order. Both buffers can be reused for the next part. */
function mesh(
  view: DataView,
  order: Uint32Array,
  spare: Uint32Array,
  emit: (text: string) => void,
) {
  const count = view.getUint32(80, true) * 3;
  for (let i = 0; i < count; i++) order[i] = i;
  const bins = new Uint32Array(2048);
  for (const axis of [8, 4, 0]) {
    for (let shift = 0; shift < 32; shift += 11) {
      bins.fill(0);
      const bin = (corner: number) => {
        const word = view.getUint32(offset(corner) + axis, true);
        return word === 0x80000000 ? 0 : (word >>> shift) & 2047; // -0 equals +0
      };
      for (let i = 0; i < count; i++) bins[bin(order[i])]++;
      let start = 0;
      for (let i = 0; i < bins.length; i++) {
        const n = bins[i];
        bins[i] = start;
        start += n;
      }
      for (let i = 0; i < count; i++) spare[bins[bin(order[i])]++] = order[i];
      [order, spare] = [spare, order];
    }
  }
  emit("<mesh><vertices>");
  let lastX = NaN,
    lastY = NaN,
    lastZ = NaN,
    index = -1;
  for (let i = 0; i < count; i++) {
    const at = offset(order[i]);
    const x = view.getFloat32(at, true),
      y = view.getFloat32(at + 4, true),
      z = view.getFloat32(at + 8, true);
    if (x !== lastX || y !== lastY || z !== lastZ) {
      if (!Number.isFinite(x + y + z)) throw new Error("Invalid 3MF vertex coordinates.");
      emit(`<vertex x="${x}" y="${y}" z="${z}"/>`);
      index++;
      lastX = x;
      lastY = y;
      lastZ = z;
    }
    spare[order[i]] = index;
  }
  emit("</vertices><triangles>");
  for (let i = 0; i < count; i += 3) {
    const a = spare[i],
      b = spare[i + 1],
      c = spare[i + 2];
    if (a === b || b === c || a === c) throw new Error("Degenerate triangle in 3MF part.");
    emit(`<triangle v1="${a}" v2="${b}" v3="${c}"/>`);
  }
  emit("</triangles></mesh>");
}

/** Worker-only packaging of already validated print meshes. Each part is an
 * independent core model object with placement exclusively on its build item. */
export function write3MF(parts: readonly ThreeMFPart[], maxBytes: number): Uint8Array<ArrayBuffer> {
  if (!parts.length || parts.length > MAX_PROJECT_LAYERS)
    throw new Error("Choose printable parts for 3MF export.");
  let largest = 0,
    inputBytes = 0;
  for (const { name, data, transform } of parts) {
    if (typeof name !== "string" || name.length > 1024) throw new Error("Invalid 3MF part name.");
    if (!rigid(transform))
      throw new Error("Invalid 3MF placement. Use rotation and translation only.");
    const faces = data.byteLength >= 84 ? new DataView(data).getUint32(80, true) : 0;
    if (faces < 4 || faces > MAX_PROJECT_TRIANGLES || data.byteLength !== 84 + faces * 50)
      throw new Error("Invalid binary STL for 3MF export.");
    largest = Math.max(largest, faces * 3);
    inputBytes += data.byteLength;
  }

  // Reserve a bounded XML batch and DEFLATE window, tables and scratch, plus
  // both the retained ZIP chunks and the final transferable byte array.
  const fixedBytes = inputBytes + largest * 8 + 2 * 1024 ** 2;
  const checkMemory = (size: number) => {
    if (!Number.isSafeInteger(maxBytes) || fixedBytes + size * 2 > maxBytes || size >= 0xffffffff)
      throw new Error(
        "3MF export exceeds the memory budget. Export fewer parts or increase export memory.",
      );
  };
  checkMemory(0);
  const order = new Uint32Array(largest),
    spare = new Uint32Array(largest);
  const chunks: Uint8Array[] = [];
  let size = 0;
  const zip = new Zip((error, chunk) => {
    if (error) throw error;
    size += chunk.byteLength;
    checkMemory(size);
    chunks.push(chunk);
  });
  const encoder = new TextEncoder();
  for (const [name, text] of [
    ["[Content_Types].xml", contentTypes],
    ["_rels/.rels", relationships],
  ]) {
    const entry = new ZipPassThrough(name);
    zip.add(entry);
    entry.push(encoder.encode(text), true);
  }
  const model = new ZipDeflate(modelPath, { level: 4, mem: 4 });
  zip.add(model);
  let batch = "";
  const flush = (final: boolean) => {
    const bytes = encoder.encode(batch);
    if (model.size + bytes.length >= 0xffffffff)
      throw new Error("3MF model exceeds ZIP size limits.");
    model.push(bytes, final);
    batch = "";
  };
  const emit = (text: string) => {
    batch += text;
    if (batch.length >= 32768) flush(false);
  };
  emit(
    `${xml}<model xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" unit="millimeter" xml:lang="en-US"><resources>`,
  );
  parts.forEach(({ name, data }, i) => {
    emit(`<object id="${i + 1}" type="model" name="${attribute(name)}">`);
    mesh(new DataView(data), order, spare, emit);
    emit("</object>");
  });
  emit("</resources><build>");
  parts.forEach(({ transform }, i) => {
    emit(`<item objectid="${i + 1}" transform="${transform.join(" ")}"/>`);
  });
  emit("</build></model>");
  flush(true);
  zip.end();
  const output = new Uint8Array(size);
  let cursor = 0;
  for (const chunk of chunks) {
    output.set(chunk, cursor);
    cursor += chunk.byteLength;
  }
  return output;
}
