import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { buffer } from "node:stream/consumers";
import test from "node:test";
import { brotliDecompressSync } from "node:zlib";
import { packEditor } from "../pack-editor.mjs";
import { serveEditor } from "../runtime-editor.mjs";

// Inspect wire bytes without a client transparently decoding the response.
async function request(dist, url, encoding, method = "GET") {
  const res = new PassThrough();
  res.writeHead = (status, headers) => Object.assign(res, { status, headers });
  const body = buffer(res);
  await serveEditor({ method, url, headers: { "accept-encoding": encoding } }, res, dist);
  return { status: res.status, headers: res.headers, bytes: await body };
}

test("offline packing keeps one lossless copy and serves original URLs and media types", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "pliant-editor-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dist = join(root, "dist");
  const editor = join(root, "editor");
  await mkdir(join(dist, "assets"), { recursive: true });
  const data = Buffer.from("Pliant model data\0".repeat(4000));
  const files = [
    ["module.wasm", "application/wasm"],
    ["worker.js", "text/javascript"],
    ["depth.bin", "application/octet-stream"],
  ];
  for (const [name] of files) await writeFile(join(dist, "assets", name), data);
  const plain = [
    ["index.html", data],
    ["LICENSE.txt", data],
    ["assets/tiny.js", Buffer.from("export default 1")],
    ["assets/random.task", randomBytes(65536)],
  ];
  for (const [name, bytes] of plain) await writeFile(join(dist, name), bytes);
  await packEditor(dist, editor);

  for (const [name, mime] of files) {
    const url = `/assets/${name}?version=123`;
    await assert.rejects(readFile(join(editor, "assets", name)), { code: "ENOENT" });
    const raw = await request(dist, url, "br");
    assert.equal(raw.headers["Content-Encoding"], undefined);
    assert.deepEqual(raw.bytes, data);
    for (const accept of ["gzip, BR", "br;q=0", "identity", undefined]) {
      const get = await request(editor, url, accept);
      const head = await request(editor, url, accept, "HEAD");
      assert.equal(get.status, 200);
      assert.equal(head.status, 200);
      assert.deepEqual(head.headers, get.headers);
      assert.equal(head.bytes.length, 0);
      assert.equal(get.headers.Vary, "Accept-Encoding");
      assert.equal(get.headers["Content-Type"], mime);
      assert.equal(get.headers["Content-Length"], get.bytes.length);
      if (accept === "gzip, BR") {
        assert.equal(get.headers["Content-Encoding"], "br");
        assert.ok(get.bytes.length < data.length);
        assert.deepEqual(brotliDecompressSync(get.bytes), data);
      } else {
        assert.equal(get.headers["Content-Encoding"], undefined);
        assert.deepEqual(get.bytes, data);
      }
    }
  }
  for (const [name, bytes] of plain) {
    assert.deepEqual(await readFile(join(editor, name)), bytes);
    assert.deepEqual((await request(editor, `/${name}`, "br")).bytes, bytes);
  }
  const wasm = "/assets/module.wasm";
  assert.equal((await request(editor, wasm, "*")).headers["Content-Encoding"], "br");
  assert.deepEqual((await request(editor, wasm, "*;q=1, br;q=0")).bytes, data);
  assert.deepEqual((await request(editor, wasm, "br;q=0.1, identity;q=1")).bytes, data);
  assert.equal((await request(editor, wasm, "br;q=0, identity;q=0")).status, 406);
  assert.equal((await request(editor, "/", "br, identity;q=0")).status, 406);
  assert.deepEqual((await request(editor, "/")).bytes, data);
  assert.equal((await request(editor, wasm, "br", "POST")).status, 405);
  for (const path of [`/.br${wasm}`, "/%2ebr/.lengths.json", `${wasm}.br`, "/missing.js"]) {
    assert.equal((await request(editor, path, "br")).status, 404);
  }
  const redirect = await request(editor, "/read-the-docs?q=case");
  assert.equal(redirect.status, 302);
  assert.equal(redirect.headers.Location, "/read-the-docs/?q=case");
});
