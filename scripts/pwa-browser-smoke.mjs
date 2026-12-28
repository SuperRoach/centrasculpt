import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { chromium } from "@playwright/test";
import { preview } from "vite";
import { createBaseProject } from "../work/test-build/layers.mjs";
import { openSculptProject, saveSculptProject } from "../work/test-build/project.mjs";
import { SDFVolume } from "../work/test-build/sdf.mjs";

const base = process.env.CENTRA_PAGES_BASE || "/";
const outDir = process.env.PWA_OUT_DIR || "dist";
const manifest = JSON.parse(await readFile(outDir + "/manifest.webmanifest", "utf8"));
assert.equal(manifest.name, "Pliant");
assert.equal(manifest.short_name, "Pliant");
assert.deepEqual(manifest.file_handlers[0].accept, { "application/x-centra-sculpt": [".form"] });
assert.deepEqual(
  manifest.file_handlers.map((handler) => handler.action),
  ["./?open=form", "./?open=stl", "./?open=cshapes"],
);
assert.deepEqual(
  manifest.shortcuts.map((item) => item.url),
  ["./?action=new", "./?action=recent", "./?action=handoff", "./?action=library"],
);
// Switch the deployed entry, bundle and worker without changing the build
// on disk. Keep the first tab open across the entire update.
const update = new Map();
const server = await preview({
  base,
  build: { outDir },
  plugins: [
    {
      name: "next-release-fixture",
      configurePreviewServer(server) {
        server.middlewares.use((request, response, next) => {
          const body = update.get(request.url);
          if (!body) return next();
          response.setHeader(
            "Content-Type",
            request.url.endsWith(".js") ? "text/javascript" : "text/html",
          );
          response.setHeader("Cache-Control", "no-cache");
          response.end(body);
        });
      },
    },
  ],
  preview: { host: "127.0.0.1", port: 5296, strictPort: true },
});
const origin = "http://127.0.0.1:5296" + base;
const output = "work/pwa";
const project = createBaseProject(new SDFVolume(32), {
  mode: "add",
  radius: 0.2,
  strength: 0.7,
  hardness: 0.3,
  camera: { position: [2, 2, 3], target: [0, 0, 0] },
});
project.name = "First";
const data = Buffer.from(saveSculptProject(project)).toString("base64");
let context, profile;
try {
  await mkdir(output, { recursive: true });
  // Chrome reports in-incognito for private contexts, even for installable apps.
  profile = await mkdtemp(output + "/profile-");
  context = await chromium.launchPersistentContext(profile, {
    viewport: { width: 1366, height: 850 },
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => {
    console.error(e);
    errors.push(e.message);
  });
  page.setDefaultTimeout(20000);
  // The test uses real Chromium writable streams in an isolated private
  // filesystem. Only picker dialogs and the OS launch event are substituted.
  await page.addInitScript(() => {
    const file = async (name) =>
      (await navigator.storage.getDirectory()).getFileHandle(name, { create: true });
    window.showDirectoryPicker = async () =>
      (await navigator.storage.getDirectory()).getDirectoryHandle("Grip", { create: true });
    window.showOpenFilePicker = async () => [await file("First.form")];
    window.showSaveFilePicker = async (options) => {
      if (options.suggestedName !== "First.form") throw Error("Wrong suggested name");
      return file("Copy.form");
    };
    if (location.search === "?open=form")
      Object.defineProperty(window, "launchQueue", {
        value: {
          setConsumer(callback) {
            void file("First.form").then((handle) => callback({ files: [handle] }));
          },
        },
      });
  });
  const menu = async (action) => {
    await page.click("#project-menu-toggle");
    if (action === "workspace") await page.click("#project-more summary");
    await page.locator('[data-project-menu="' + action + '"]').click();
  };
  const message = async (value) =>
    page.locator("#project-message").filter({ hasText: value }).waitFor({ state: "attached" });
  const opened = async (name) =>
    page.waitForFunction((n) => document.title === n + " — Pliant", name);
  const bytes = async (name) =>
    page.evaluate(async (n) => {
      const handle = await (await navigator.storage.getDirectory()).getFileHandle(n);
      return btoa(
        Array.from(new Uint8Array(await (await handle.getFile()).arrayBuffer()), (c) =>
          String.fromCharCode(c),
        ).join(""),
      );
    }, name);
  const drop = async (name, payload) =>
    page.evaluate(
      ({ name, payload }) => {
        const transfer = new DataTransfer();
        transfer.items.add(
          new File([Uint8Array.from(atob(payload), (x) => x.charCodeAt(0))], name),
        );
        for (const event of ["dragover", "drop"]) {
          if (
            document.body.dispatchEvent(
              new DragEvent(event, { bubbles: true, cancelable: true, dataTransfer: transfer }),
            )
          )
            throw Error("Default file navigation was not prevented.");
        }
      },
      { name, payload },
    );
  await page.goto(origin, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#project-menu-toggle");
  const cdp = await context.newCDPSession(page);
  const info = await cdp.send("Page.getAppManifest");
  assert.deepEqual(
    info.errors.filter((e) => e.critical),
    [],
  );
  assert.equal(info.url, origin + "manifest.webmanifest");
  await page.waitForFunction(
    () => document.querySelector("#offline-status")?.textContent === "Ready offline",
  );
  const menuButton = "#project-menu-toggle";
  const dot = menuButton + "[data-news]";
  const current = (await page.locator("#about-version").textContent()).replace("Version ", "");
  assert.equal(await page.locator(dot).count(), 0, "No update badge on a first visit");
  assert.equal(await page.evaluate(() => localStorage.getItem("pliant.whats-new.read")), current);
  const installability = await cdp.send("Page.getInstallabilityErrors");
  assert.deepEqual(installability.installabilityErrors, []);
  const cache = await page.evaluate(async (encoded) => {
    const dir = await navigator.storage.getDirectory();
    const handle = await dir.getFileHandle("First.form", { create: true });
    const stream = await handle.createWritable();
    await stream.write(Uint8Array.from(atob(encoded), (x) => x.charCodeAt(0)));
    await stream.close();
    const key = (await caches.keys()).find((key) => key.startsWith("centra-sculpt:"));
    return (await (await caches.open(key)).keys()).map((r) => r.url);
  }, data);
  assert(cache.every((url) => url.startsWith(origin)));
  assert(
    !cache.some((url) => /camera-ai\/|camera-(people|hands|depth)-worker-|ort-wasm-/.test(url)),
    "Camera AI is opt-in",
  );
  // Pip ships with the app. No user projects belong in the static cache.
  assert.deepEqual(
    cache.filter((url) => url.endsWith(".form")),
    [origin + "about/pip.form"],
  );
  for (const file of [
    "assets/library-worker-",
    "assets/export-worker-",
    "assets/recovery-worker-",
    "clay-audio/foam.wav",
    "read-the-docs/index.html",
    "connect/index.html",
    "icons/form-256.png",
  ])
    assert(
      cache.some((url) => url.startsWith(origin + file)),
      file,
    );
  console.log("Cached", cache.length, "assets under", base);
  const workers = (await readdir(outDir + "/assets")).filter((name) =>
    /^camera-(people|hands|depth)-worker-.*\.js$/.test(name),
  );
  assert.equal(workers.length, 3);
  const loadCameraModel = (workerName) =>
    page.evaluate(
      async ({ origin, name }) => {
        const worker = new Worker(origin + "assets/" + name, { type: "module" });
        try {
          return await new Promise((resolve, reject) => {
            const timeout = setTimeout(() => reject(new Error("AI startup timed out")), 30000);
            worker.onerror = (event) => reject(new Error(event.message));
            worker.onmessage = ({ data }) => {
              clearTimeout(timeout);
              if (data.type === "error") reject(new Error(data.message));
              else resolve(data.type);
            };
            worker.postMessage({ type: "init", base: origin + "camera-ai" });
          });
        } finally {
          worker.terminate();
        }
      },
      { origin, name: workerName },
    );
  for (const workerName of workers) assert.equal(await loadCameraModel(workerName), "ready");
  await page.click("#project-menu-toggle");
  await page.locator("#project-menu").screenshot({ path: output + "/menu.png" });
  await page.evaluate(() => {
    const prompt = new Event("beforeinstallprompt", { cancelable: true });
    prompt.prompt = async () => ({ outcome: "accepted" });
    window.dispatchEvent(prompt);
  });
  await page.click("#install-app");
  assert(await page.locator("#install-app").isHidden());
  await menu("open-file");
  await opened("First.form");
  await page.waitForSelector("#header-save[data-state=saved]");
  await page.keyboard.press("Control+Shift+s");
  await opened("Copy.form");
  await message("Saved to Copy.form");
  const copy = await bytes("Copy.form");
  assert.equal(await bytes("First.form"), data);
  await page.locator("#viewport > canvas").first().click();
  await page.waitForSelector("#header-save[data-state=unsaved]");
  page.once("dialog", (dialog) => dialog.dismiss());
  await drop("Other.form", data);
  assert.match(await page.title(), /^Copy\.form/);
  await page.keyboard.press("Control+s");
  await page.waitForSelector("#header-save[data-state=saved]");
  const edited = await bytes("Copy.form");
  assert.notEqual(edited, copy);
  assert.equal(await bytes("First.form"), data);
  const reopened = openSculptProject(Uint8Array.from(Buffer.from(edited, "base64")).buffer);
  assert.equal(reopened.name, "First");
  await drop("broken.form", "YWJj");
  await message("Open failed");
  assert.match(await page.title(), /^Copy\.form/);
  await drop("Drop.form", data);
  await opened("Drop.form");
  await drop("other.txt", data);
  await message("ending in .form");
  assert.match(await page.title(), /^Drop\.form/);
  console.log("Save As, stroke, Save, cancelled replacement and drag/drop passed");
  await context.setOffline(true);
  const offlineLaunch = await page.goto(origin + "?open=form", { waitUntil: "domcontentloaded" });
  assert(offlineLaunch.fromServiceWorker());
  for (const workerName of workers) assert.equal(await loadCameraModel(workerName), "ready");
  console.log("AI loaded on demand and restarted offline.");
  await opened("First.form");
  await page.waitForSelector("#header-save[data-state=saved]");
  await page.locator("#viewport > canvas").first().click();
  await page.waitForSelector("#header-save[data-state=unsaved]");
  await page.keyboard.press("Meta+s");
  await message("Saved to First.form");
  assert.notEqual(await bytes("First.form"), data);
  await menu("save-project");
  await message("Saved in this browser");
  const help = await context.newPage();
  const docs = await help.goto(origin + "read-the-docs/", { waitUntil: "domcontentloaded" });
  assert(docs.fromServiceWorker());
  assert.equal(await help.title(), "Pliant field guide");
  await help.locator('article a[href="quest.html#tracked-ar"]').first().click();
  await help.locator("#tracked-ar").waitFor();
  assert.ok(await help.locator("#ar-recovery").count());
  await help.goBack();
  await help.locator('article a[href="install.html"]').click();
  await help.locator("#offline").waitFor();
  await help
    .locator('article img[src="screenshots/install-offline.png"]')
    .evaluate((img) => img.decode());
  await help.locator(".pf-trigger-btn").click();
  await help.locator("pagefind-modal dialog input").fill("Moonraker");
  await help.locator('.pf-result-link[href*="export.html"]').first().click();
  await help
    .locator('article img[src="screenshots/plate-faces.png"]')
    .evaluate((img) => img.decode());
  await help.close();
  const setup = await context.newPage();
  const guide = await setup.goto(origin + "connect/", { waitUntil: "domcontentloaded" });
  assert(guide.fromServiceWorker());
  await setup.getByRole("button", { name: "Approve change" }).click();
  assert.match(await setup.locator("#measurement").innerText(), /100 mm/);
  await setup.close();
  const demo = await context.newPage();
  const about = await demo.goto(origin + "about/", { waitUntil: "domcontentloaded" });
  assert(about.fromServiceWorker());
  await demo.getByRole("link", { name: "Sculpt Pip" }).click();
  await demo.locator(".first-strokes").filter({ hasText: "Wonky horn" }).waitFor();
  await demo.close();
  console.log("Offline About opened an editable Pip.");
  const folderFiles = async (path = "") =>
    page.evaluate(async (path) => {
      const root = await window.showDirectoryPicker();
      const dir = path ? await root.getDirectoryHandle(path) : root;
      const names = [];
      for await (const name of dir.keys()) names.push(name);
      return names.sort();
    }, path);
  const folderBytes = async (path) =>
    page.evaluate(async (path) => {
      let dir = await window.showDirectoryPicker();
      const parts = path.split("/");
      const name = parts.pop();
      for (const part of parts) dir = await dir.getDirectoryHandle(part);
      const file = await (await dir.getFileHandle(name)).getFile();
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = reject;
        reader.onload = () => resolve(reader.result.split(",")[1]);
        reader.readAsDataURL(file);
      });
    }, path);
  await menu("workspace");
  await page.fill("#folder-name", "Prototype");
  await page.click("#save-folder");
  await opened("Prototype.form");
  const firstRevision = await folderBytes("Prototype.form");
  const mesh = Buffer.from(
    "solid face\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid face",
  ).toString("base64");
  await drop("Guide.stl", mesh);
  await message("Reference added");
  await page.waitForSelector("#header-save[data-state=unsaved]");
  await page.keyboard.press("Control+s");
  await page.waitForSelector("#header-save[data-state=saved]");
  const latest = await folderBytes("Prototype.form");
  assert.notEqual(latest, firstRevision);
  assert.equal(await folderBytes("Versions/Prototype-v0001.form"), firstRevision);
  await page.click("#open-export");
  await page.locator("#export-advanced").evaluate((el) => {
    el.open = true;
  });
  await page.selectOption("#export-format", "stl");
  await page.click("#export");
  await page.click(".save-export-folder");
  await page.locator("#export-result").filter({ hasText: "Grip/Exports" }).waitFor();
  const exports = await folderFiles("Exports");
  assert.equal(exports.length, 2);
  assert(exports.some((name) => name.endsWith(".stl")));
  assert(exports.some((name) => name.endsWith("-print-report.json")));
  await page.click("#close-export");
  const shortcut = await page.goto(origin + "?action=recent", { waitUntil: "domcontentloaded" });
  assert(shortcut.fromServiceWorker());
  const recent = page.locator("#recent-files button").filter({ hasText: "Grip / Prototype.form" });
  await recent.click();
  await opened("Prototype.form");
  await menu("workspace");
  await page.click("#copy-assets");
  await page.locator("#workspace-status").filter({ hasText: "Preview saved." }).waitFor();
  assert.equal(await folderBytes("References/Guide.stl"), mesh);
  assert.equal((await folderFiles("Previews")).length, 1);
  await page.click("#show-versions");
  await page.locator("#folder-files button").waitFor();
  await page.locator("#project-workspace").screenshot({ path: output + "/folders.png" });
  await page.click("#folder-files button");
  await message("Version opened");
  assert.equal(await page.title(), "Pliant");
  assert.equal(await folderBytes("Prototype.form"), latest);
  await menu("workspace");
  await page.click("#clear-recent");
  await page.waitForSelector("#clear-recent", { state: "hidden" });
  await page.click("#open-folder");
  page.once("dialog", (dialog) => dialog.accept());
  await page.click("#folder-files button");
  await opened("Prototype.form");
  await drop("Bad.cshapes", "YWJj");
  await page.locator("dialog[aria-label='Personal Shapes']").waitFor();
  await page.keyboard.press("Escape");
  assert.equal(await folderBytes("Prototype.form"), latest);
  console.log(
    "Offline project folders, STL import, export report, versions, shortcut, recents and shape backup preview passed",
  );
  await page.evaluate(() => {
    window.showSaveFilePicker = undefined;
    window.showOpenFilePicker = undefined;
  });
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), menu("open-file")]);
  await chooser.setFiles({
    name: "Read-only.form",
    mimeType: "application/octet-stream",
    buffer: Buffer.from(data, "base64"),
  });
  await opened("Read-only.form");
  await page.keyboard.press("Control+Shift+s");
  await page.fill("#file-copy input", "Backup");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.click('#file-copy [value="save"]'),
  ]);
  assert.equal(download.suggestedFilename(), "Backup.form");
  const backup = await readFile(await download.path());
  assert.equal(openSculptProject(Uint8Array.from(backup).buffer).name, "First");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.click("#project-menu-toggle");
  const bounds = await page.locator("#project-menu").boundingBox();
  assert(bounds.x >= 0 && bounds.x + bounds.width <= 390);
  await page.locator("#project-menu").screenshot({ path: output + "/menu-mobile.png" });
  assert.deepEqual(errors, []);
  console.log(
    "Offline cold navigation, launch handler, edit, direct save, Library and Help passed",
  );
  await context.setOffline(false);
  const html = await readFile(outDir + "/index.html", "utf8");
  const worker = await readFile(outDir + "/sw.js", "utf8");
  const asset = html.match(/assets\/editor-[\w-]+\.js/)[0];
  const replacement = "assets/editor-next0001.js";
  update.set(base + "index.html", html.replaceAll(asset, replacement));
  update.set(
    base + replacement,
    (await readFile(outDir + "/" + asset, "utf8")) + "\nwindow.nextRelease = true;",
  );
  update.set(
    base + "sw.js",
    worker.replaceAll(asset, replacement).replace(/const version="[^"]+"/, 'const version="next"'),
  );
  const launch = await context.newPage();
  await launch.goto(origin);
  await launch.waitForFunction(() => window.nextRelease);
  await page.waitForFunction(
    () => document.querySelector("#offline-status")?.textContent.startsWith("Update ready"),
    null,
    { polling: 200 },
  );
  assert.ok(
    await page.locator("#project-menu").isVisible(),
    "The update left the active tab alone",
  );
  assert.equal(await page.evaluate(() => window.nextRelease), undefined);
  await context.setOffline(true);
  await launch.goto(origin + "index?v=next");
  await launch.waitForFunction(() => window.nextRelease);
  assert.equal(await launch.locator(dot).count(), 0, "A rebuilt bundle alone is not a new version");
  await launch.setViewportSize({ width: 360, height: 740 });
  // Older releases already had a controlling worker but no read marker.
  await launch.evaluate(() => localStorage.removeItem("pliant.whats-new.read"));
  await launch.reload();
  await launch.locator(dot).waitFor();
  assert.equal(await launch.locator(dot).getAttribute("data-news"), current);
  assert.equal(await launch.locator("dialog[open]").count(), 0);
  await launch.locator(menuButton).press("Enter");
  const news = launch.locator('[data-project-menu="whats-new"]');
  await news.waitFor();
  await launch.screenshot({ path: output + "/updates-menu.png" });
  await launch.keyboard.press("Escape");
  await launch.reload();
  await launch.locator(dot).waitFor();
  const secondTab = await context.newPage();
  await secondTab.goto(origin);
  await secondTab.locator(dot).waitFor();
  await launch.locator(menuButton).click();
  await news.click();
  const notes = launch.locator("#release-notes");
  await notes.waitFor();
  assert.equal(await notes.locator("h3").count(), 1);
  assert.equal(await notes.locator("h3").getAttribute("data-release"), current);
  await launch.screenshot({ path: output + "/updates-notes.png" });
  await secondTab.locator(dot).waitFor({ state: "detached" });
  await secondTab.close();
  await launch.keyboard.press("Escape");
  assert.ok(await notes.isHidden());
  assert.equal(await launch.locator("#sculpt-layout").getAttribute("aria-pressed"), "true");
  assert.equal(await launch.evaluate(() => document.activeElement.id), "project-menu-toggle");
  await launch.reload();
  await launch.locator(menuButton).waitFor();
  assert.equal(await launch.locator(dot).count(), 0);
  // Visitors who skipped a release see all new entries, and can also read them in Settings.
  await launch.evaluate(() =>
    localStorage.setItem(
      "pliant.whats-new.read",
      document.querySelectorAll("#whats-new [data-release]")[2].dataset.release,
    ),
  );
  await launch.reload();
  await launch.locator(dot).click();
  await news.click();
  assert.equal(await notes.locator("h3").count(), 2);
  await notes.getByRole("button", { name: "Close" }).click();
  await launch.evaluate(() =>
    localStorage.setItem(
      "pliant.whats-new.read",
      document.querySelectorAll("#whats-new [data-release]")[1].dataset.release,
    ),
  );
  await launch.reload();
  await launch.locator(dot).waitFor();
  await launch.locator("#studio-layout").click();
  await launch.locator("#whats-new > summary").click();
  await launch.locator(dot).waitFor({ state: "detached" });
  assert.equal(await launch.evaluate(() => localStorage.getItem("pliant.whats-new.read")), current);
  await launch.close();
  console.log(
    "Offline release notices passed for first visits, upgrades, skipped versions, Settings and two tabs.",
  );
  console.log("First launch after release, open project preserved and offline update passed");
} finally {
  await context?.close();
  if (profile) await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  await server.close();
}
