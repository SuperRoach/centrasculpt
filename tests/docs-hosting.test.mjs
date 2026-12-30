import assert from "node:assert/strict";
import { access, readdir, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { basename, resolve } from "node:path";
import { test } from "node:test";
import { docsMiddleware } from "../scripts/docs-vite.mjs";
import { ciTestGroup } from "../scripts/test-config.mjs";
import { openSculptProject } from "../work/test-build/project.mjs";

// Run this on the build runner so removing a matrix entry cannot skip the check itself.
test("the Pages workflow schedules each test group exactly once", async () => {
  const workflow = await readFile(".github/workflows/pages.yml", "utf8");
  const matrix = workflow.match(/^\s+group:\s*\[([^\]]+)\]/m);
  assert.ok(matrix, "Expected an inline group list in the test matrix");
  const scheduled = matrix[1].split(",").map((group) => group.trim());
  const files = (await readdir("tests")).filter((file) => file.endsWith(".test.mjs"));
  const required = new Set(files.map(ciTestGroup));
  assert.deepEqual(["pages", ...scheduled].sort(), [...required].sort());
});

test("built pages reference existing bundles at the configured Pages path", async () => {
  const base = process.env.CENTRA_PAGES_BASE;
  for (const page of ["index.html", "paging.html", "about.html", "connect/index.html"]) {
    const html = await readFile(`dist/${page}`, "utf8");
    const script = html.match(/<script\b[^>]*\bsrc="([^"]+)"/)?.[1];
    assert.ok(script, `No entry script in ${page}`);
    if (base) assert.ok(script.startsWith(`${base}assets/`), `${page} references ${script}`);
    await access(`dist/assets/${basename(script)}`);
  }
});

test("Connector setup is reachable from About and keeps editor code off its landing page", async () => {
  const base = process.env.CENTRA_PAGES_BASE || "/";
  const html = await readFile("dist/connect/index.html", "utf8");
  assert.ok((await readFile("dist/about.html", "utf8")).includes(`href="${base}connect/"`));
  assert.ok(html.includes(`href="${base}read-the-docs/agents.html"`));
  assert.ok(html.includes(`href="${base}"`));
  assert.match(html, /Pliant → Connect assistant…/);
  assert.doesNotMatch(html, /<!-- connector-|Loading Pliant…|src="[^"]*\/assets\/editor-/);
  const tag = process.env.PLIANT_CONNECTOR_RELEASE;
  if (!tag) {
    assert.match(html, /Public downloads aren’t available yet/);
    assert.doesNotMatch(html, /releases\/download|href="[^"]+\.(dmg|exe|deb)"/);
  } else {
    assert.equal((html.match(/aria-label="Download (macOS|Windows|Linux)/g) ?? []).length, 3);
    assert.doesNotMatch(html, /Public downloads aren’t available yet/);
    const version = tag.slice("connector-v".length).split("-")[0];
    const releases = "https://github.com/SuperRoach/pliantsculpt/releases";
    assert.ok(html.includes(`href="${releases}/tag/${tag}"`), "Missing pinned release notes");
    for (const suffix of ["mac-arm64.dmg", "win-x64.exe", "linux-x64.deb"]) {
      const url = `${releases}/download/${tag}/Pliant-Connector-${version}-${suffix}`;
      assert.ok(html.includes(`href="${url}"`), `Missing installer for ${suffix}`);
      assert.ok(html.includes(`href="${url}.sha256"`), `Missing checksum for ${suffix}`);
    }
    if (tag.includes("-preview.")) {
      assert.match(html, /Public preview/);
      assert.match(html, /not notarized/i);
      assert.doesNotMatch(html, /Linux signature|\.deb\.asc/);
    } else {
      assert.match(html, /Linux signature/);
      assert.doesNotMatch(html, /Public preview/);
    }
  }
});

test("both About paths serve the same standalone page with links back to the editor", async () => {
  const base = process.env.CENTRA_PAGES_BASE || "/";
  const about = await readFile("dist/about.html", "utf8");
  assert.equal(await readFile("dist/about/index.html", "utf8"), about);
  assert.match(about, /<title>About Pliant/);
  assert.ok(about.includes(`href="${base}"`));
  assert.doesNotMatch(about, /Loading Pliant…|src="[^"]*\/assets\/editor-/);
});

test("the About page download opens with the editable horn from the walkthrough", async () => {
  const data = await readFile("dist/about/pip.form");
  const project = openSculptProject(
    data.buffer.slice(data.byteOffset, data.byteOffset + data.length),
  );
  assert.equal(project.name, "Pip");
  assert.ok(project.layerStack.layers.some((layer) => layer.name === "Wonky horn"));
});

// Run after npm run build, as in npm run check: verify the actual deployable output.
test("the app build includes the complete guide and generated search, without QA endpoints", async () => {
  const routes = JSON.parse(await readFile("read-the-docs-pls/routes.json", "utf8"));
  for (const route of routes) {
    const html = await readFile(`dist/read-the-docs/${route}`, "utf8");
    assert.match(html, /data-pagefind-body/);
    assert.match(html, /href="pagefind\/pagefind-component-ui\.css"/);
  }
  for (const asset of [
    "style.css",
    "app.js",
    "favicon.svg",
    "pagefind/pagefind.js",
    "pagefind/pagefind-component-ui.css",
    "pagefind/pagefind-component-ui.js",
    "screenshots/workspace.png",
  ]) {
    assert.ok((await readFile(`dist/read-the-docs/${asset}`)).length);
  }
  await assert.rejects(readFile("dist/read-the-docs/browser-qa.html"), { code: "ENOENT" });
  const ui = await readFile("src/ui.ts", "utf8");
  assert.match(ui, /id="project-help" href="\$\{import.meta.env.BASE_URL\}read-the-docs\/"/);
  assert.match(ui, /target="_blank" rel="noopener" aria-label="Help — opens in a new tab"/);
});

test("development guide routing serves assets, redirects the directory and refuses missing or escaping paths", async () => {
  const middleware = docsMiddleware(resolve("dist/read-the-docs"), "/sculpt/");
  const server = createServer((req, res) => middleware(req, res, () => res.writeHead(418).end()));
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const origin = `http://127.0.0.1:${server.address().port}`;
  try {
    const redirect = await fetch(`${origin}/sculpt/read-the-docs?from=help`, {
      redirect: "manual",
    });
    assert.equal(redirect.status, 302);
    assert.equal(redirect.headers.get("location"), "/sculpt/read-the-docs/?from=help");
    const index = await fetch(`${origin}/sculpt/read-the-docs/`);
    assert.equal(index.status, 200);
    assert.match(await index.text(), /What shall we make\?/);
    const script = await fetch(`${origin}/sculpt/read-the-docs/pagefind/pagefind.js`);
    assert.equal(script.status, 200);
    assert.equal(script.headers.get("content-type"), "text/javascript");
    const screenshot = await fetch(`${origin}/sculpt/read-the-docs/screenshots/workspace.png`);
    assert.equal(screenshot.status, 200);
    assert.equal(screenshot.headers.get("content-type"), "image/png");
    assert.ok((await screenshot.arrayBuffer()).byteLength > 1000);
    const head = await fetch(`${origin}/sculpt/read-the-docs/`, { method: "HEAD" });
    assert.equal(head.status, 200);
    assert.equal(await head.text(), "");
    assert.equal((await fetch(`${origin}/sculpt/read-the-docs/missing.html`)).status, 404);
    assert.equal((await fetch(`${origin}/sculpt/read-the-docs/%2e%2e%2findex.html`)).status, 403);
    assert.equal((await fetch(`${origin}/sculpt/read-the-docs/`, { method: "POST" })).status, 405);
    assert.equal((await fetch(`${origin}/sculpt/editor`)).status, 418);
  } finally {
    await new Promise((done) => server.close(done));
  }
});
