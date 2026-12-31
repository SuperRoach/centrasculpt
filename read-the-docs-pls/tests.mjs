import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, access, readdir } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { tools } from "../scripts/agent-schemas.mjs";
const root = dirname(fileURLToPath(import.meta.url));
import { createHash } from "node:crypto";
import { markSvg } from "../src/pliant-mark.js";
import { esc, pages, shots } from "./pages.mjs";
const read = (f) => readFile(resolve(root, f), "utf8");
const routes = JSON.parse(await read("routes.json"));
test("stable public routes are unique, intentional and fully generated", async () => {
  assert.deepEqual(
    pages.map((p) => `${p.id}.html`),
    routes,
  );
  assert.equal(new Set(routes).size, routes.length);
  assert.equal(routes.length, 31);
  assert.deepEqual(JSON.parse(await read("dist/routes.json")), routes);
});
test("all guide pages share the editor mark and use the article title when shared", async () => {
  assert.equal(await read("dist/favicon.svg"), await read("../public/favicon.svg"));
  assert.equal(await read("dist/pliant-mark.js"), await read("../src/pliant-mark.js"));
  for (const page of pages) {
    const html = await read(`dist/${page.id}.html`);
    const title = page.id === "index" ? "Pliant field guide" : `${page.title} · Pliant field guide`;
    assert.ok(html.includes(`<title>${esc(title)}</title>`), page.id);
    assert.ok(html.includes(`property="og:title" content="${esc(title)}"`), page.id);
    const oembed = JSON.parse(await read(`dist/${page.id}.oembed.json`));
    assert.equal(oembed.title, title);
    assert.ok(html.includes(markSvg), page.id);
    assert.doesNotMatch(html, /(?:Centra|Pliant) Sculpt\b|◎/);
  }
});
test("every internal link, fragment, script and stylesheet resolves inside output", async () => {
  for (const route of routes) {
    const html = await read(`dist/${route}`);
    for (const [, href] of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
      if (/^https?:/.test(href)) continue;
      assert.ok(!href.startsWith("/"), `root-absolute path: ${href}`);
      const [file, hash] = href.split("#");
      const target = file || route;
      await access(resolve(root, "dist", target));
      if (hash)
        assert.ok((await read(`dist/${target}`)).includes(`id="${hash}"`), `${route} -> ${href}`);
    }
    const ids = [...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(new Set(ids).size, ids.length, `${route}: duplicate IDs`);
  }
});
test("each page has language, unique title, landmarks, skip link, current navigation and reading links", async () => {
  for (const route of routes) {
    const html = await read(`dist/${route}`);
    for (const marker of [
      'lang="en-AU"',
      'name="viewport"',
      'class="skip"',
      'id="main"',
      'aria-label="All guides"',
      'class="brand" href="index.html"',
      'aria-label="Previous and next guides"',
      "data-pagefind-body",
      'aria-controls="sidebar"',
      '<pagefind-modal-trigger',
      '<pagefind-modal',
    ])
      assert.ok(html.includes(marker), `${route}: ${marker}`);
    assert.doesNotMatch(html, /class="(?:eyebrow|breadcrumbs|lead)"/);
    assert.equal((html.match(/<h1>/g) || []).length, 1);
    assert.equal((html.match(/aria-current="page"/g) || []).length, 1);
  }
});
test("Pagefind builds real index fragments, metadata and browser assets", async () => {
  const files = await readdir(resolve(root, "dist/pagefind"));
  for (const f of ["pagefind.js", "pagefind-component-ui.js", "pagefind-component-ui.css", "pagefind-entry.json"])
    assert.ok(files.includes(f));
  assert.ok((await readdir(resolve(root, "dist/pagefind/fragment"))).length >= pages.length);
  const entry = JSON.parse(await read("dist/pagefind/pagefind-entry.json"));
  assert.ok(entry.languages["en-au"]);
});
test("critical topics, commands, format units and limitations are documented", () => {
  const by = (id) => pages.find((p) => p.id === id).body;
  const topics = {
    "tool-wheel": [
      "Clay",
      "Smooth",
      "Flatten",
      "Inflate",
      "Stamp",
      "Move Tool",
      "Tube",
      "Transform Layer",
      "Cut",
      "Paint",
      "Mask",
      "World Settings",
      "Build → Enclosure",
      "Build → Visual inspection",
      "Project → My Shapes",
      "Pin section",
      "Pin to wheel",
      "Layer options",
      "Change favourite",
      "Remove pin",
      "Live Boolean Shapes",
    ],
    install: ["PWA", "Open with", "Ready offline", "Working offline", "Download copy", "Add to Dock"],
    desktop: ["Detach layers", "Open viewer", "Cmd/Ctrl + Shift + S", "Cmd/Ctrl + Z", "Cmd/Ctrl + Shift + Z", "E / D / C", "R / F / V", "G / T"],
    quest: ["Quest handoff", "Send copy", "Accept copy", "Support stick left/right", "Support stick up/down", "Both grips", "adb reverse"],
    primitives: ["Cone", "Capsule", "Torus", "Tyre shape", "Pyramid"],
    text: [
      "Helvetiker Regular",
      "1–20 supported characters",
      "Letter height",
      "Letter spacing",
      "Depth",
      "Union",
      "Difference",
      "counters",
      "desktop-only",
      ".form",
      "GLB",
      "STL",
    ],
    lighting: [
      "Three-Point Lighting",
      "Key",
      "Fill",
      "Rim",
      "Ambient / Environment",
      "Inspection Light",
      "1024 × 1024",
      "PCF soft",
      "Passthrough",
    ],
    enclosures: [
      "Guide me through an enclosure",
      "Inspect local Boolean",
      "Build inspection",
      "Back to sculpt",
      "outside elevation",
      "inside face",
      "Mounting posts",
      "Bore diameter",
      "translation snap",
      "Face Resize",
      "wall/corner",
      "lid fit",
    ],
    inspection: ["Build → Visual inspection", "Case Lid", "Run inspection", "Evidence and limits",
      "Manufacturing profiles", "Inspect model", "Download profiles", "Dismiss preview", "Undo correction"],
    layers: ["Layer role and purpose", "Set intent", "Sculpt overlay", "Pick on surface", "Create and sculpt", "Carve recess"],
    references: ["Preview constraints", "Release constraints", "Preview with STL", "Clay resolution", "Convert to Clay", "Convert and add overlay"],
    export: [
      "Bambu Studio",
      "OctoPrint",
      "Moonraker",
      "Upload G-code",
      "Opposite of automatic",
      "Download 3MF",
      "All visible parts",
      "bed contact",
      "visible sculpt overlays",
      "384, 768 and 1024 MiB",
      "3,500,000 prepared triangles, Standard 2,000,000 and High 1,200,000",
      "Actual size (1:1)",
      "200 mm",
      "millimetres",
      "metres",
      "192³",
      "256³",
      "fallback",
      "0.025",
      "Current layer",
      "All visible layers",
      "Unified Boolean",
      "triangle",
      "memory",
    ],
    projects: ["Restore selected checkpoint", "Discard and continue", "Open folder", "View versions", "Request persistent storage", "Install Pliant", "Ready offline", "Save As…", "Open .form", "Save to File", ".form", "recovery", "browser profile", "personal-shapes", "Save selected as Shape", "lossless gzip", "Base centre"],
    agents: [
      'href="https://pliantsculpt.com/connect/"',
      "Set up Codex",
      "all current and future tools",
      "Manual settings",
      "edit directly",
      "Claude Desktop",
      "Other MCP",
      "Connect assistant…",
      "six-digit code",
      "separate libraries",
      "AI provider",
      "Review before applying",
      "Each session starts read-only",
      "config.toml",
      "mcp.json",
      "dev:agent",
      "Approve connection",
      "Allow editing",
      "get_capabilities",
    ],
    "agent-troubleshooting": [
      "[mcp_servers.pliant]",
      'default_tools_approval_mode = "approve"',
      "managed policies",
    ],
    faq: ["Personal Shapes", "Use as Stamp", "My Shapes", "sparse clay", "40 modelling slots", "Quest"],
  };
  for (const [id, words] of Object.entries(topics))
    for (const word of words) assert.ok(by(id).includes(word), `${id} missing ${word}`);
});
test("the Codex checkout example leaves the installed connector settings alone", () => {
  const example = pages.find(p => p.id === "agents").body.split("<h2>Configure Codex</h2>")[1];
  assert.match(example, /codex mcp add pliant_dev --/);
  assert.match(example, /\[mcp_servers\.pliant_dev\]/);
  assert.doesNotMatch(example, /codex mcp add pliant --|\[mcp_servers\.pliant\]|default_tools_approval_mode/);
});
test("holder proposal and documented tool arguments validate against CURRENT executable MCP schemas", () => {
  const body = pages.find((p) => p.id === "holder").body;
  const code = body
    .match(/<pre><code>(\{[\s\S]*?)<\/code><\/pre>/)[1]
    .replaceAll("&quot;", '"')
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");
  const proposal = JSON.parse(code);
  tools.propose_changes.schema.parse(proposal);
  assert.equal(proposal.steps.length, 14);
  assert.equal(proposal.steps.filter((s) => s.command.type === "primitive.create").length, 5);
  for (const line of body.split("\n")) {
    const m = line.match(
      /^(get_proposal|apply_approved_proposal|get_booleans|get_bounds|capture_scene_preview|undo) (\{.*\})/,
    );
    if (m) tools[m[1]].schema.parse(JSON.parse(m[2].replaceAll("&quot;", '"')));
  }
});
test("install guide covers automatic checks and updating an open project safely", () => {
  const guide = pages.find((page) => page.id === "install").body;
  assert.match(guide, /checks for updates automatically.*open it online or reconnect/);
  assert.match(guide, /Update ready.*Save your work and refresh.*About Pliant/);
  assert.match(guide, /green dot.*Pliant → What’s New.*Settings → What’s New/);
  assert.doesNotMatch(guide, /close all Pliant tabs and windows/i);
});
test("phone guide covers camera settings, the printed size and the camera exit", async () => {
  const phone = pages.find((page) => page.id === "quest").body.split('id="mobile-passthrough"')[1];
  const controls = await read("../src/camera-controls.ts");
  const labels = [...controls.matchAll(/button\("[^"]+", "([^"]+)"\)/g)].map((m) => m[1]);
  assert.ok(labels.includes("Camera tracking") && labels.includes("AI occlusion"));
  for (const label of labels) assert.ok(phone.includes(label), `Missing phone control ${label}`);
  const [, size] = (await read("../src/camera-marker.ts")).match(/MARKER_MM = (\d+)/);
  assert.ok(phone.includes(`${size} mm`));
  assert.match(phone, /100%/);
  assert.match(phone, /camera stays on/i);
  assert.match(phone, /Resume camera/);
  assert.match(phone, /stop the camera/i);
  const prompt = "Tap to position · Tracking off";
  assert.ok((await read("../src/camera-effects.ts")).includes(prompt));
  const camera = phone.split('id="camera-tracking"')[0];
  const firstView = camera.indexOf("appears in the centre");
  const place = camera.indexOf("Settings → Place model");
  assert.ok(firstView >= 0 && place > firstView && camera.indexOf(prompt) > place);
});
test("the phone guide shows the model before optional surface placement and explains recovery", () => {
  const guide = pages.find((page) => page.id === "quest").body;
  const start = guide.split('id="tracked-ar"')[1].split('id="ar-anchors"')[0];
  const entry = start.indexOf("Enter AR");
  const firstView = start.indexOf("appears in front of you");
  const searching = start.indexOf("dashed ring");
  const ready = start.indexOf("solid mint");
  const place = start.indexOf("Settings → Place on surface");
  assert.ok(entry >= 0 && firstView > entry && searching > firstView && ready > searching && place > ready);
  const preview = start.slice(ready, place);
  assert.match(preview, /live depth.*preview.*shadow.*before you tap/i);
  assert.match(preview, /tap the ring.*place.*lock.*even if.*no shadow/i);
  assert.match(preview, /tap elsewhere/i);
  assert.match(preview, /vibration.*ready.*place the clay/);
  assert.match(start, /table edge.*Slide back.*tracking briefly drops/);
  assert.ok(start.indexOf("Tap anywhere in the view") > place);
  assert.match(start, /Tap to place in front.*floating/);
  assert.match(start, /Settings → Recenter.*floating view/);
  assert.match(start, /different surface.*Settings → Place on surface/);
  assert.match(start, /Inspect<\/strong>.*one finger.*rotate.*Pinch to resize.*slide two fingers.*along the shelf.*keeps tracking/);
  assert.match(start, /actual size, pinch zoom is locked.*still slide.*Fit.*resize/);
  assert.match(guide.split('id="ar-depth"')[1], /Occlusion<\/strong> starts off.*Recenter.*pauses while you aim/);
  const shadow = guide.split('id="ar-depth"')[1].split('id="ar-room-scan"')[0];
  assert.match(shadow, /Contact shadow<\/strong> is on by default.*soft shadow/);
  assert.match(shadow, /pinch.*slide.*two fingers.*soft shadow follows.*measure the shelf/);
  assert.doesNotMatch(shadow, /pan or zoom releases/);
  assert.match(shadow, /each foot.*window.*right/);
  assert.match(shadow, /depth readings stop.*turn it off.*Settings → Depth tools/);
});
test("tracked AR guide explains placement, measurement and keeping a room scan", async () => {
  const guide = pages.find((page) => page.id === "quest").body.split('id="tracked-ar"')[1];
  const controls = await read("../src/xr-tracked-ar.ts") + await read("../src/xr-depth-tools.ts");
  const scan = await read("../src/xr-room-scan.ts");
  for (const label of [
    "Place on surface", "Surfaces &amp; measurements", "Table or floor", "Wall",
    "Measure distance", "Clear measurement", "Contact shadow", "Collision alerts",
    "Start room scan", "Show scan points", "Pause scan", "Resume scan",
    "Export points (.ply)", "Clear scan",
  ]) {
    assert.ok(controls.includes(label), `Check renamed AR control ${label}`);
    assert.ok(guide.includes(label), `Missing AR control ${label}`);
  }
  const capacity = Number(scan.match(/const capacity = ([\d_]+)/)[1].replaceAll("_", ""));
  const cm = Number(scan.match(/const cellMetres = ([\d.]+)/)[1]) * 100;
  assert.ok(guide.includes(capacity.toLocaleString("en-AU")));
  assert.ok(guide.includes(`${cm} cm`));
  assert.match(guide, /positions in metres/);
  assert.match(guide, /leaving AR.*tracking space.*erases/);
});
test("tracked AR guide distinguishes saved placement, temporary lights and editable clay", async () => {
  const guide = pages.find((page) => page.id === "quest").body;
  const sectionText = (section) => guide.split(`id="${section}"`)[1]?.split("<h")[0];
  for (const [section, file, labels] of [
    ["ar-anchors", "xr-anchor-panel", [
      "Save anchor", "Return to anchor", "Forget anchor",
      "Save with two marks", "Align to marks", "Forget marks",
    ]],
    ["ar-light", "xr-tracked-ar", ["Match room lighting"]],
    ["ar-scan-clay", "xr-depth-tools", ["Convert to clay"]],
  ]) {
    const passage = sectionText(section);
    assert.ok(passage, `Missing phone guide section ${section}`);
    const controls = await read(`../src/${file}.ts`);
    for (const label of labels) {
      assert.ok(controls.includes(label), `Check renamed AR control ${label}`);
      assert.ok(passage.includes(label), `Missing ${label} in ${section}`);
    }
  }
  const [, spacing] = (await read("../src/xr-alignment.ts")).match(/Pick marks ([^.]+) apart/);
  const anchors = sectionText("ar-anchors");
  assert.ok(anchors.includes(`${spacing} apart`));
  assert.match(anchors, /same order/);
  assert.match(anchors, /Both methods remember the position, angle and size you saved/);
  assert.match(anchors, /save the project separately/i);
  const light = sectionText("ar-light");
  assert.match(light, /Match room lighting<\/strong> is on by default.*Waiting.*On.*Retry/);
  assert.match(light, /studio lights.*turn the option off/i);
  assert.match(light, /Glossy.*before entering AR/);
  assert.match(light, /On \+ reflections/);
  const [, layer] = (await read("../src/xr-scan-clay.ts")).match(/name: "([^"]+)"/);
  const clay = sectionText("ar-scan-clay");
  assert.ok(clay.includes(`<strong>${layer}</strong> layer`));
  for (const term of ["Undo", "Clear scan", ".form"]) assert.ok(clay.includes(term), term);
});
test("documentation source facts still match app bindings and limits", async () => {
  assert.match(await read("../src/clay-volume.ts"), /DEFAULT_CLAY_BACKEND: ClayBackend = "sparse"/);
  assert.match(await read("../src/personal-shape-ui.ts"), /open.textContent = "My Shapes"/);
  const toolSource = await read("../src/editor-tool-state.ts");
  assert.ok(
    toolSource.includes(
      '["clay", "smooth", "flatten", "inflate", "stamp", "move", "tube", "transform"]',
    ),
  );
  assert.ok(toolSource.includes('id: "cut", label: "Cut"'));
  const shortcuts = await read("../src/xr-support-shortcuts.ts");
  for (const action of ['action: "undo"', 'action: "redo"', 'menu: "tool-wheel"', 'menu: "layers"'])
    assert.ok(shortcuts.includes(action));
  const format = await read("../src/project-format.ts");
  assert.match(format, /MAX_PROJECT_LAYERS = 40;/);
  assert.match(format, /MAX_DETAIL_LAYERS = 8;/);
  assert.match(await read("../src/triangle-limits.ts"), /MAX_PROJECT_TRIANGLES = 3_500_000;/);
  assert.match(pages.find((p) => p.id === "brushes").body, /Refine a copy.*253³.*3,500,000/);
  assert.doesNotMatch(JSON.stringify(pages), /20-layer capacity|20-layer and sampling/);
  assert.doesNotMatch(JSON.stringify(pages), /World → Visual inspection|World Settings → (?:Measure|Project)/);
  assert.match(await read("../src/export-mesh.ts"), /EXPORT_MEMORY_BUDGETS_MIB = \[256, 384, 768, 1024\]/);
  assert.ok((await read("../src/export-dialog.ts")).includes("Actual size (1:1)"));
});

test("the installation guide covers the shipped launch shortcuts and file types", async () => {
  const install = pages.find(p => p.id === "install");
  const manifest = JSON.parse(await read("../public/manifest.webmanifest"));
  assert.equal(install.group, "Start here");
  assert.ok(pages.find(p => p.id === "index").body.includes('href="install.html"'));
  for (const { name } of manifest.shortcuts) assert.ok(install.body.includes(name), name);
  for (const handler of manifest.file_handlers) {
    for (const ext of Object.values(handler.accept).flat())
      assert.ok(install.body.toLowerCase().includes(ext), ext);
  }
});

test("the four projects can be started from home and each has a result and checkpoints", () => {
  const tutorials = pages.filter(p => p.tutorial);
  const home = pages.find(p => p.id === "index");
  const index = pages.find(p => p.id === "all-guides");
  assert.deepEqual(tutorials.map(p => p.id), ["quick-start", "holder", "enclosure-tutorial", "labelled-enclosure"]);
  for (const p of pages) {
    if (p !== index) assert.ok(index.body.includes('href="' + p.id + '.html"'), p.id);
    assert.doesNotMatch(p.body, /data-shot=|data-tutorials|16 sculpt\/source layers|Phase 9|Inspection light shadows toggle/);
  }
  for (const p of tutorials) {
    assert.ok(home.body.includes('href="' + p.id + '.html"'));
    assert.ok(p.body.includes('src="screenshots/' + p.image + '.png"'));
    assert.equal(shots.find(s => s.name === p.image).kind, "model");
    for (const marker of ["New Project", "Download .form", 'class="checkpoint"', 'class="screenshot controls"'])
      assert.ok(p.body.includes(marker), p.id + " missing " + marker);
  }
  assert.equal(tutorials[0].body.match(/<h2>\d+\. /g).length, 8);
  assert.match(tutorials[1].body, /110 × 27 × 50 mm/);
  for (const step of ["All visible parts", "Opposite of automatic", "Auto · Lid exterior down", "Download 3MF", "Marked printable parts"])
    assert.ok(tutorials[2].body.includes(step), "Missing case export step " + step);
  assert.match(tutorials[2].body, /0\.3 mm/);
  assert.match(tutorials[2].body, /overlap/i);
  assert.match(tutorials[3].body, /Middle · 384 MiB/);
  assert.match(tutorials[3].body, /Z 13\.3 mm/);
  assert.match(tutorials[3].body, /about <strong>30 × 17 × 27 mm/);
});

test("home highlights follow search with illustrated links to the guides", () => {
  const home = pages.find(p => p.id === "index").body;
  const cards = home.split('<div class="cards highlights">')[1];
  assert.ok(home.indexOf("Look something up") < home.indexOf('id="highlights"'));
  assert.equal(cards.match(/<div><a href=/g).length, 8);
  assert.equal(cards.match(/<svg aria-hidden="true"|<img src=/g).length, 8);
  for (const link of ["quest.html#headset-passthrough", "quest.html#mobile-passthrough", "paint.html", "export.html"])
    assert.ok(cards.includes('href="' + link + '"'), link);
});

test("the Quest walkthrough separates brush assignment, persistent modes and Options that stay open", async () => {
  const guide = await read("dist/tool-wheel.html");
  const headings = ["primary-tool", "section-1", "section-2", "change-mode", "keep-options-open", "move-variant"];
  let index = -1;
  for (const id of headings) {
    const position = guide.indexOf(`<h2 id="${id}">`);
    assert.ok(position > index, id);
    index = position;
  }
  const text = guide.replace(/<[^>]+>/g, "");
  assert.match(text, /Tool trigger.*primary tool.*settings stay closed/);
  assert.match(text, /Support trigger.*triangle.*tick still on Clay/);
  assert.match(text, /hold the Support trigger.*segmented amber ring.*return to Clay/);
  assert.match(text, /double-tap A on the right Tool hand or X on the left.*next stroke/);
  assert.match(text, /Support stick centred.*stay open.*same button again.*Close/);
  assert.match(text, /sliders in the middle of the lower row.*Release it to close/);
  assert.doesNotMatch(text, /Options in the centre|in a grid for reading/);
  const quest = await read("dist/quest.html");
  for (const id of ["primary-tool", "change-mode", "keep-options-open"])
    assert.ok(quest.includes(`href="tool-wheel.html#${id}"`), id);
});

test("the palette has nine sectors, eleven shortcuts in headset order and distinct badge artwork", async () => {
  const html = await read("dist/tool-wheel.html");
  assert.deepEqual([...html.matchAll(/data-wheel="\d+"[^>]*><span>([^<]+)<\/span>/g)].map(m => m[1]),
    ["Clay", "Smooth", "Flatten", "Inflate", "Stamp", "Move", "Tube", "Transform", "Cut"]);
  const ids = ["mask", "paint", "snap", "layers", "references", "options", "world", "build", "project", "resize", "pin"];
  assert.deepEqual([...html.matchAll(/data-shortcut="([^"]+)"/g)].map(m => m[1]), ids);
  const images = [...html.matchAll(/src="palette\/([\w-]+)\.png"/g)].map(m => m[1]);
  assert.deepEqual(new Set(images), new Set(["ring", ...ids, "badge-add", "badge-subtract", "badge-smooth"]));
  assert.deepEqual(new Set(await readdir(resolve(root, "palette"))), new Set(images.map(id => id + ".png")));
});

test("screenshots match the local capture record and have meaningful captions", async () => {
  const names = new Set(shots.map(s => s.name));
  assert.equal(shots.length, names.size);
  assert.deepEqual(new Set((await readdir(resolve(root, "screenshots"))).filter(f => f.endsWith(".png"))),
    new Set(shots.map(s => s.name + ".png")));
  const used = new Set(), hashes = new Set();
  for (const s of shots) {
    const png = await readFile(resolve(root, "screenshots", s.name + ".png"));
    hashes.add(createHash("sha256").update(png).digest("hex"));
    assert.equal(png.subarray(1, 4).toString(), "PNG");
    assert.equal(png.readUInt32BE(16), s.width);
    assert.equal(png.readUInt32BE(20), s.height);
    assert.equal(s.scale, 2);
    assert.equal(s.width, s.clip.width * s.scale);
    assert.equal(s.height, s.clip.height * s.scale);
    assert.ok(s.caption.trim() && s.build && Number.isFinite(Date.parse(s.captured)), s.name);
    assert.match(s.url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
    assert.ok(["model", "controls", "overview"].includes(s.kind));
    assert.ok(s.clip.x >= 0 && s.clip.y >= 0);
    assert.ok(s.clip.x + s.clip.width <= s.viewport.width && s.clip.y + s.clip.height <= s.viewport.height);
    if (s.kind === "controls") assert.ok(s.clip.width <= s.viewport.width / 2, s.name + " needs a closer crop");
    if (s.kind === "overview") assert.equal(s.name, "workspace");
  }
  assert.equal(hashes.size, shots.length, "duplicate screenshot");
  for (const p of pages) {
    for (const [tag] of p.body.matchAll(/<img [^>]+>/g)) {
      const artwork = tag.match(/src="palette\/([\w-]+)\.png"/);
      if (artwork) {
        assert.equal(p.id, "tool-wheel");
        const image = await readFile(resolve(root, "palette", artwork[1] + ".png"));
        assert.equal(image.subarray(1, 4).toString(), "PNG");
        assert.ok(tag.includes(`width="${image.readUInt32BE(16)}" height="${image.readUInt32BE(20)}"`));
        assert.match(tag, /alt="[^"]+"/);
        continue;
      }
      const name = tag.match(/src="screenshots\/([\w-]+)\.png"/)?.[1];
      const shot = shots.find(s => s.name === name);
      assert.ok(shot, p.id + " " + tag);
      assert.ok(tag.includes('width="' + shot.width + '" height="' + shot.height + '"'));
      if (p.id === "index") assert.match(tag, /alt=""/); // The card link supplies its text.
      else {
        assert.match(tag, /alt="[^"]+"/);
        used.add(name);
      }
    }
    for (const [html] of p.body.matchAll(/<figure class="screenshot [\s\S]*?<\/figure>/g)) {
      assert.match(html, /data-zoom/);
      assert.ok(html.match(/<figcaption>([\s\S]+?)<\/figcaption>/)?.[1].trim());
    }
  }
  assert.deepEqual(used, names);
});
