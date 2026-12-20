import assert from "node:assert/strict";
import test from "node:test";
import { printerStatus, uploadGcode } from "../work/test-build/printer-api.mjs";

const octo = {
  server: "octoprint",
  address: "https://printer.invalid/octo/",
  key: "private-test-key",
  allowHttp: false,
};
const moon = {
  server: "moonraker",
  address: "http://192.168.1.42:7125",
  key: "",
  allowHttp: true,
};
const signal = new AbortController().signal;
const gcode = new File(["; inert simulated slicer output"], "Grip v1.GCODE");

test("OctoPrint reports status and uses only the job API, with a header-scoped key", async (t) => {
  const request = t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      state: "Printing",
      job: { file: { name: "job.gcode" } },
      progress: { completion: 15.7 },
    }),
  );
  assert.deepEqual(await printerStatus(octo, signal), {
    state: "Printing",
    name: "job.gcode",
    percent: 16,
  });
  const [url, init] = request.mock.calls[0].arguments;
  assert.equal(url, "https://printer.invalid/octo/api/job");
  assert.deepEqual(init, {
    method: "GET",
    body: undefined,
    headers: { "X-Api-Key": octo.key },
    cache: "no-store",
    redirect: "error",
    credentials: "omit",
    referrerPolicy: "no-referrer",
    signal,
  });
});

test("Moonraker reports status and file progress with no key on a trusted server", async (t) => {
  const status = {
    print_stats: { state: "paused", filename: "job.gcode" },
    virtual_sdcard: { progress: 0.22 },
  };
  const request = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ result: { status } }),
  );
  assert.deepEqual(await printerStatus(moon, signal), {
    state: "paused",
    name: "job.gcode",
    percent: 22,
  });
  const [url, init] = request.mock.calls[0].arguments;
  assert.equal(url, `${moon.address}/printer/objects/query?print_stats&virtual_sdcard`);
  assert.deepEqual(init.headers, {});
  assert.equal(init.method, "GET");
  delete status.virtual_sdcard;
  assert.equal((await printerStatus(moon, signal)).percent, undefined);
});

test("Uploads are multipart copies with distinct names and no start, queue or select instructions", async (t) => {
  const names = new Set();
  const request = t.mock.method(globalThis, "fetch", async (url, init) => {
    const f = init.body.get("file");
    const path = f.name;
    names.add(path);
    const result = url.endsWith("/api/files/local")
      ? names.size === 1
        ? { files: { local: { path } } }
        : { file: { path } }
      : { result: { item: { path, root: "gcodes" }, print_started: false, print_queued: false } };
    return Response.json(result, { status: 201 });
  });
  for (const connection of [octo, octo, moon]) {
    const name = await uploadGcode(connection, gcode, signal);
    const [url, init] = request.mock.calls.at(-1).arguments;
    assert.equal(
      url,
      connection === octo
        ? "https://printer.invalid/octo/api/files/local"
        : `${moon.address}/server/files/upload`,
    );
    assert.equal(init.method, "POST");
    assert.deepEqual([...init.body.keys()], connection === octo ? ["file"] : ["root", "file"]);
    if (connection === moon) assert.equal(init.body.get("root"), "gcodes");
    const file = init.body.get("file");
    assert.equal(await file.text(), await gcode.text());
    assert.match(file.name, /^Grip-v1-[\da-f]{12}\.gcode$/);
    assert.equal(name, file.name);
    assert.equal(init.redirect, "error");
  }
  assert.equal(names.size, 3);
});

test("Malformed URLs, embedded secrets and public or unacknowledged HTTP never reach fetch", async (t) => {
  const request = t.mock.method(globalThis, "fetch", () => Response.error());
  for (const address of [
    "ftp://printer.local",
    "https://user:key@printer.local",
    "https://printer.local?key=private",
    "https://printer.local/#key",
    "http://192.168.1.42.proxy.invalid",
    "http://example.net",
    "http://172.32.0.1",
    "/printer",
  ]) {
    await assert.rejects(printerStatus({ ...moon, address }, signal), /URL|HTTPS/);
  }
  await assert.rejects(printerStatus({ ...moon, allowHttp: false }, signal), /trust/);
  await assert.rejects(printerStatus({ ...octo, key: "test\nkey" }, signal), /API key/);
  assert.equal(request.mock.callCount(), 0);
});

test("Reject empty, binary, mesh, project and cancelled uploads before fetch", async (t) => {
  const request = t.mock.method(globalThis, "fetch", () => Response.error());
  for (const file of [
    new File([], "a.gcode"),
    new File(["\0"], "a.gcode"),
    new File(["mesh"], "a.stl"),
    new File(["clay"], "a.form"),
  ]) {
    await assert.rejects(uploadGcode(octo, file, signal), /\.gcode/);
  }
  await assert.rejects(uploadGcode(octo, gcode, AbortSignal.abort()), { name: "AbortError" });
  assert.equal(request.mock.callCount(), 0);
});

test("Do not report a successful upload on malformed, unconfirmed or unexpected job responses", async (t) => {
  const results = [
    new Response("html"),
    Response.json({ file: { path: "other.gcode" } }),
    Response.json({ print_started: true }),
    Response.json({ print_queued: true }),
  ];
  t.mock.method(globalThis, "fetch", async () => results.shift());
  await assert.rejects(uploadGcode(octo, gcode, signal), /JSON/);
  await assert.rejects(uploadGcode(octo, gcode, signal), /confirm/);
  for (let i = 0; i < 2; i++)
    await assert.rejects(uploadGcode(moon, gcode, signal), /Check the printer immediately/);
});

test("Surface actionable errors without forwarding API errors or access keys", async (t) => {
  const results = [
    new Response(octo.key, { status: 403 }),
    new Response(octo.key, { status: 409 }),
    Response.json({ error: octo.key }),
  ];
  t.mock.method(globalThis, "fetch", async () => {
    if (!results.length) throw Error(octo.key);
    return results.shift();
  });
  for (const expected of [/Access denied/, /HTTP 409/, /Missing job status/, /CORS/]) {
    await assert.rejects(printerStatus(octo, signal), (e) => {
      assert.match(e.message, expected);
      assert.doesNotMatch(e.message, /private-test-key/);
      return true;
    });
  }
});
