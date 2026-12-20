import assert from "node:assert/strict";
import test from "node:test";
import { createBaseProject } from "../work/test-build/layers.mjs";
import { openSculptProject, saveSculptProject } from "../work/test-build/project.mjs";
import { ProjectBrowser } from "../work/test-build/project-browser.mjs";
import {
  assertProjectName,
  projectFile,
  suggestedProjectName,
  writeProjectFile,
} from "../work/test-build/project-files.mjs";
import { addRecent, saveAttachments, versions } from "../work/test-build/project-folders.mjs";
import { SDFVolume } from "../work/test-build/sdf.mjs";

const archive = () =>
  saveSculptProject(
    createBaseProject(new SDFVolume(17), {
      mode: "add",
      radius: 0.2,
      strength: 1,
      hardness: 0.5,
      camera: { position: [2, 2, 3], target: [0, 0, 0] },
    }),
  );
function disk(name = "One.form") {
  let modified = 2;
  const handle = {
    kind: "file",
    name,
    bytes: archive(),
    allowed: true,
    opens: 0,
    aborts: 0,
    isSameEntry: async (other) => other === handle,
    requestPermission: async () => (handle.allowed ? "granted" : "denied"),
    getFile: async () => new File([handle.bytes], name, { lastModified: modified }),
    externalEdit() {
      modified++;
    },
    async createWritable(options) {
      assert.equal(options.mode, "exclusive");
      handle.opens++;
      let pending;
      return {
        async write(data) {
          pending = data instanceof Blob ? await data.arrayBuffer() : data;
          handle.duringWrite?.();
          if (handle.fail === "write") throw Error("disk full");
        },
        async close() {
          if (handle.fail === "close") throw Error("commit failed");
          handle.bytes = pending;
          modified++;
        },
        async abort() {
          handle.aborts++;
        },
      };
    },
  };
  return handle;
}

async function fixture() {
  let key = "clean",
    ready = true;
  const handle = disk();
  const browser = new ProjectBrowser(
    {},
    {
      key: () => key,
      ready: () => ready,
      changed() {},
      encode: async () => archive(),
    },
  );
  browser.adopted(null, "Model");
  browser.file = projectFile(await handle.getFile(), key, handle);
  return {
    browser,
    handle,
    edit() {
      key += "*";
    },
    block() {
      ready = false;
    },
  };
}

test("direct save tracks only the committed revision and updates the target after Save As", async () => {
  const { browser, handle, edit } = await fixture();
  const copy = disk("Copy.form");
  assert(!browser.dirty);
  edit();
  assert(browser.dirty);
  const original = handle.bytes;
  await browser.saveToFile(async (suggested) => {
    assert.equal(suggested, "One.form");
    return copy;
  });
  assert(!browser.error, browser.status);
  assert(!browser.dirty);
  assert.equal(browser.file.handle, copy);
  assert.equal(openSculptProject(copy.bytes).name, "Model");
  edit();
  await browser.saveToFile();
  assert.equal(handle.bytes, original);
  assert.equal(copy.opens, 2);
  assert.equal(browser.file.lastModified, 4);
  assert(!browser.dirty);
  assert.equal(browser.current, null);
  assert.equal(browser.savedKey, "");
  browser.adopted({ id: "library" }, "Other", true);
  assert.equal(browser.file, undefined);
  assert.equal(browser.dirty, false);
  browser.adopted(null, "Recovery");
  assert.equal(browser.file, undefined);
  assert(browser.dirty);
});

test("cancelled Save As and permission denial preserve the binding and the dirty revision", async () => {
  const { browser, handle, edit } = await fixture();
  edit();
  const old = browser.file;
  await browser.saveToFile(async () => {
    throw new DOMException("Cancelled", "AbortError");
  });
  assert(!browser.error);
  assert.match(browser.status, /cancelled/);
  handle.allowed = false;
  await browser.saveToFile();
  assert(browser.error);
  assert.equal(browser.file, old);
  assert.match(browser.status, /Save As/);
  assert(browser.dirty);
  assert(!browser.busy && !browser.saving);
  assert.equal(handle.opens, 0);
});

test("stale file handles refuse in-place writes, including an alias picked in Save As", async () => {
  const { browser, handle, edit } = await fixture();
  edit();
  handle.externalEdit();
  await browser.saveToFile();
  assert.match(browser.status, /changed on disk/);
  await browser.saveToFile(async () => ({ ...handle }));
  assert.match(browser.status, /changed on disk/);
  assert.equal(handle.opens, 0);
  const target = disk("New.form");
  await browser.saveToFile(async () => target);
  assert.equal(target.opens, 1);
  assert.equal(browser.file.handle, target);
  assert(!browser.dirty);
});

for (const failure of ["write", "close", "external", "edit", "busy"]) {
  test("staged write aborts on " + failure + " without publishing a saved revision", async () => {
    const { browser, handle, edit, block } = await fixture();
    edit();
    const original = handle.bytes,
      old = browser.file;
    handle.fail = failure;
    handle.duringWrite = () => {
      if (failure === "external") handle.externalEdit();
      if (failure === "edit") edit();
      if (failure === "busy") block();
    };
    await browser.saveToFile();
    assert(browser.error);
    assert.equal(handle.aborts, 1);
    assert.equal(browser.file, old);
    assert.equal(handle.bytes, original);
    assert(browser.dirty);
    assert(!browser.saving);
  });
}

test("only .form destinations are writable and an edit during encoding opens no stream", async () => {
  assert.doesNotThrow(() => assertProjectName("DRAWING.FORM"));
  assert.throws(() => assertProjectName("notes.form.txt"), /ending in/);
  assert.equal(suggestedProjectName(" A/B? "), "A-B-.form");
  assert.equal(suggestedProjectName("Probe.form"), "Probe.form");
  const bad = disk("Original.stl");
  await assert.rejects(
    writeProjectFile(
      undefined,
      async () => bad,
      "One",
      "clean",
      archive,
      () => true,
    ),
    /ending in/,
  );
  assert.equal(bad.opens, 0);
  const { browser, handle, edit } = await fixture();
  browser.port.encode = async () => {
    edit();
    return archive();
  };
  await browser.saveToFile();
  assert.equal(handle.opens, 0);
  assert(browser.error);
  assert(browser.dirty);
});

function directory(name = "Grip") {
  const entries = new Map();
  return {
    name,
    kind: "directory",
    values: () => entries.values(),
    allowed: true,
    async requestPermission() {
      return this.allowed ? "granted" : "denied";
    },
    async getFileHandle(name, { create } = {}) {
      if (!entries.has(name)) {
        if (!create) throw new DOMException("Missing", "NotFoundError");
        const handle = disk(name);
        handle.bytes = new ArrayBuffer(0);
        entries.set(name, handle);
      }
      return entries.get(name);
    },
    async getDirectoryHandle(name, { create } = {}) {
      if (!entries.has(name)) {
        if (!create) throw new DOMException("Missing", "NotFoundError");
        entries.set(name, directory(name));
      }
      return entries.get(name);
    },
  };
}

test("folder saves archive previous native bytes and version only the same document", async () => {
  const { browser, edit } = await fixture();
  const target = { name: "Case.form", directory: directory() };
  await browser.saveToFile(undefined, target);
  assert.equal(browser.file.directory, target.directory);
  const file = browser.file.handle;
  const v1 = file.bytes;
  edit();
  browser.name = "Grip";
  await browser.saveToFile();
  assert(!browser.error, browser.status);
  const v2 = file.bytes;
  edit();
  browser.name = "Grip with holes";
  await browser.saveToFile(async () => file);
  const history = await versions(target.directory, target.name);
  assert.deepEqual(
    history.map((f) => f.name),
    ["Case-v0002.form", "Case-v0001.form"],
  );
  assert.deepEqual(history[0].bytes, v2);
  assert.deepEqual(history[1].bytes, v1);
  assert.equal(openSculptProject(file.bytes).name, "Grip with holes");
  assert.deepEqual(await versions(target.directory, "Other.form"), []);
  await browser.saveToFile(async () => disk("Copy.form"));
  assert.equal(browser.file.directory, undefined);
});

test("folder collisions, denied access and failed archives keep the original file and dirty flags", async () => {
  const { browser, edit } = await fixture();
  const target = { name: "Case.form", directory: directory() };
  await browser.saveToFile(undefined, target);
  const before = browser.file;
  const original = before.handle.bytes;
  edit();
  await browser.saveToFile(undefined, target);
  assert.match(browser.status, /already exists/);
  target.directory.allowed = false;
  await browser.saveToFile();
  assert.match(browser.status, /denied/);
  target.directory.allowed = true;
  target.directory.getDirectoryHandle = async () => {
    throw Error("disk full");
  };
  await browser.saveToFile();
  assert.match(browser.status, /Original kept/);
  assert.equal(before.handle.aborts, 1);
  assert(browser.dirty);
  assert.equal(browser.file, before);
  assert.equal(before.handle.bytes, original);
});

test("folder exports avoid overwriting older attachments and reject stale sources", async () => {
  const root = directory();
  const saved = (content, current = () => true) =>
    saveAttachments(root, "Exports", [{ name: "Grip.stl", data: new Blob([content]) }], current);
  assert.deepEqual(await saved("first"), ["Grip.stl"]);
  assert.deepEqual(await saved("second"), ["Grip-2.stl"]);
  await assert.rejects(
    saved("stale", () => false),
    /Source changed/,
  );
  const exports = await root.getDirectoryHandle("Exports");
  const handle = await exports.getFileHandle("Grip.stl");
  assert.equal(await (await handle.getFile()).text(), "first");
  assert.equal([...exports.values()].length, 2);
});

test("recents distinguish files with the same name and keep at most eight handles, no project bytes", async () => {
  const { browser } = await fixture();
  let recent = await addRecent([], browser.file);
  const first = recent[0];
  recent = await addRecent(recent, { ...browser.file, handle: disk(first.handle.name) });
  assert.equal(recent.length, 2);
  recent = await addRecent(recent, browser.file);
  assert.equal(recent.length, 2);
  assert.equal(recent[0].handle, first.handle);
  for (let i = 0; i < 10; i++) recent = await addRecent(recent, { handle: disk(i + ".form") });
  assert.equal(recent.length, 8);
  assert.equal(recent[0].handle.name, "9.form");
  assert.deepEqual(Object.keys(recent[0]).sort(), ["directory", "handle", "opened"]);
});
