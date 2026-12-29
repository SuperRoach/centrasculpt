import { copyFile, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, extname, join, relative, sep } from "node:path";
import { promisify } from "node:util";
import { brotliCompress, constants } from "node:zlib";

const compress = promisify(brotliCompress);
const candidates = new Set([".js", ".mjs", ".css", ".wasm", ".bin", ".task", ".tflite", ".form"]);

// Keep the website build intact. Only the offline copy uses Brotli, with a
// single representation on disk and original lengths for identity and HEAD.
export async function packEditor(dist, dest) {
  const lengths = {};
  const entries = await readdir(dist, { recursive: true, withFileTypes: true });
  await mkdir(dest, { recursive: true });
  if ((await readdir(dest)).length) throw new Error("Stage the editor in an empty directory.");
  for (const entry of entries) {
    if (entry.isDirectory()) continue;
    const source = join(entry.parentPath, entry.name);
    const path = relative(dist, source);
    if (!entry.isFile()) throw new Error(`Expected a regular editor file: ${source}`);
    if (candidates.has(extname(source)) && (await stat(source)).size >= 32 * 1024) {
      const bytes = await readFile(source);
      const packed = await compress(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 8 } });
      if (bytes.length - packed.length >= 4096) {
        const target = join(dest, ".br", path);
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, packed);
        lengths[path.split(sep).join("/")] = bytes.length;
        continue;
      }
    }
    const target = join(dest, path);
    await mkdir(dirname(target), { recursive: true });
    await copyFile(source, target);
  }
  if (Object.keys(lengths).length)
    await writeFile(join(dest, ".br", ".lengths.json"), JSON.stringify(lengths));
}
