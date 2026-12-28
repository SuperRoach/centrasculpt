import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { buildGuide } from "../scripts/brand-guide.mjs";
import { socialHead } from "../scripts/social-head.mjs";
import { markSvg } from "../src/pliant-mark.js";

test("the committed brand guide is current and self-contained", async () => {
  const html = await readFile("docs/brand.html", "utf8");
  assert.ok(html === (await buildGuide()), "Refresh docs/brand.html with npm run brand");
  assert.ok(!html.includes("/* PLIANT_") && html.includes(markSvg.slice(0, 100)));
  assert.ok(!/<script[^>]*src=|\bimport\s+.+\s+from\s+["']/.test(html));
  for (const [, url] of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
    assert.ok(url.startsWith("data:") || url.startsWith("#"), "External asset in the brand guide");
  }
  for (const [, url] of html.matchAll(/url\(['"]?([^'")]+)/g)) {
    assert.ok(url.startsWith("data:"), "External font in the brand guide");
  }
});

test("the Pliant startup, guide, favicon and install icons use the shared artwork", async () => {
  const manifest = JSON.parse(await readFile("dist/manifest.webmanifest", "utf8"));
  assert.equal(manifest.name, "Pliant");
  assert.equal(manifest.short_name, "Pliant");
  assert.match(manifest.description, /3D sculpting in your browser and VR/);
  assert.equal(manifest.id, "./");
  const editor = await readFile("dist/index.html", "utf8");
  assert.ok(editor.includes(markSvg));
  assert.ok((await readFile("dist/about.html", "utf8")).includes(markSvg));
  assert.match(editor, /href="[^"]*favicon.svg"/);
  assert.match(editor, /3D sculpting in your browser and VR/);
  assert.ok((await readFile("dist/read-the-docs/index.html", "utf8")).includes(markSvg));
  assert.deepEqual(
    await readFile("dist/read-the-docs/favicon.svg"),
    await readFile("dist/favicon.svg"),
  );
  const paths = Array.from(markSvg.matchAll(/<path d="([^"]+)"/g), (match) => match[1]);
  assert.ok(paths.length > 0);
  for (const file of [
    "favicon.svg",
    "icons/pliant.svg",
    "icons/form.svg",
    "icons/pliant-mark.svg",
    "icons/pliant-mark-light.svg",
  ]) {
    const asset = await readFile("dist/" + file, "utf8");
    for (const path of paths)
      assert.ok(asset.includes(path), file + " is stale. Run npm run brand.");
  }
  for (const icon of [
    ...manifest.icons,
    ...manifest.file_handlers[0].icons,
    { src: "icons/apple-touch-icon.png", sizes: "180x180" },
  ]) {
    const png = await readFile("dist/" + icon.src);
    assert.equal(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, icon.sizes);
  }
});

test("sharing supports Pages subdirectories and escapes HTML without changing oEmbed text", () => {
  const page = {
    title: 'Clay & "tools" < Pliant',
    description: "Use <layers> & brushes",
    path: "read-the-docs/example.html",
  };
  for (const [env, root] of [
    [{}, "https://pliantsculpt.com/"],
    [{ CENTRA_PAGES_BASE: "/studio/" }, "https://pliantsculpt.com/studio/"],
    [
      { PLIANT_SITE_URL: "https://example.org/parts", CENTRA_PAGES_BASE: "/parts/" },
      "https://example.org/parts/",
    ],
  ]) {
    const { head, oembed } = socialHead(page, env);
    assert.ok(head.includes(`href="${root}${page.path}"`));
    assert.ok(head.includes(`content="${root}pliant-share.png"`));
    assert.match(head, /Clay &amp; &quot;tools&quot; &lt; Pliant/);
    assert.match(head, /Use &lt;layers> &amp; brushes/);
    assert.equal(JSON.parse(oembed).title, page.title);
  }
});

test("the editor, About, Connector and every guide page have static previews with working oEmbed links", async () => {
  const image = await readFile("dist/pliant-share.png");
  assert.equal(image.subarray(1, 4).toString(), "PNG");
  assert.equal(image.readUInt32BE(16), 1200);
  assert.equal(image.readUInt32BE(20), 630);
  const routes = JSON.parse(await readFile("read-the-docs-pls/routes.json", "utf8"));
  const root = JSON.parse(await readFile("dist/oembed.json", "utf8")).provider_url;
  for (const path of [
    "index.html",
    "about.html",
    "connect/index.html",
    ...routes.map((route) => `read-the-docs/${route}`),
  ]) {
    const head = (await readFile(`dist/${path}`, "utf8")).split("</head>")[0];
    const url = root + (path === "about.html" ? "about" : path.replace(/index\.html$/, ""));
    assert.ok(head.includes(`rel="canonical" href="${url}"`), path);
    assert.ok(head.includes(`property="og:url" content="${url}"`), path);
    assert.match(head, /name="twitter:card" content="summary_large_image"/);
    const title = head.match(/<title>(.+?)<\/title>/)?.[1];
    assert.match(title, /Pliant/);
    assert.doesNotMatch(title, /Pliant Sculpt/);
    for (const type of ["og", "twitter"]) {
      assert.ok(head.includes(`"${type}:title" content="${title}"`), path);
      assert.ok(head.includes(`"${type}:image" content="${root}pliant-share.png"`), path);
    }
    const endpoint = new URL(head.match(/type="application\/json\+oembed" href="([^"]+)"/)?.[1]);
    assert.ok(endpoint.href.startsWith(root));
    assert.equal(endpoint.searchParams.get("url"), url);
    const file = endpoint.pathname.slice(new URL(root).pathname.length);
    const data = JSON.parse(await readFile(`dist/${file}`, "utf8"));
    assert.equal(data.type, "link");
    assert.equal(data.version, "1.0");
    assert.equal(data.provider_name, "Pliant");
    assert.equal(
      data.title.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;"),
      title,
    );
    assert.equal(data.thumbnail_url, `${root}pliant-share.png`);
    assert.deepEqual([data.thumbnail_width, data.thumbnail_height], [1200, 630]);
  }
});
