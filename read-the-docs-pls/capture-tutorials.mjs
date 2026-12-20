// Each lesson starts in a new context. The actions here double as walkthrough checks.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const button = (p, name) => p.getByRole("button", { name, exact: true });
const tool = async (p, name) => {
  await p.click("#build-layout");
  await expand(p.locator("#sidebar-tools > details").filter({ has: p.getByText(name, { exact: true }) }));
};
const menu = async (p, name) => {
  await p.click("#project-menu-toggle");
  await button(p.locator("#project-menu"), name).click();
};
const ready = p => p.locator("#header-save:enabled").waitFor({ timeout: 90000 });
async function start(p, name, contents = "empty") {
  await menu(p, "New Project");
  await p.locator('[data-library-action="project-name"]').fill(name);
  await p.getByLabel("Start with", { exact: true }).selectOption(contents);
  await p.locator(".library-name-form").getByLabel("Resolution", { exact: true }).selectOption("64");
  await button(p, "Create Project").click();
  const discard = p.locator('[data-library-action="library:discard-replace"]');
  const form = p.getByRole("dialog", { name: "Project library", exact: true });
  await Promise.race([discard.waitFor(), form.waitFor({ state: "hidden" })]);
  if (await discard.isVisible()) await discard.click();
  await form.waitFor({ state: "hidden" });
  await p.locator("#project-message").filter({ hasText: "New project" }).waitFor({ state: "attached" });
  await ready(p);
  if (contents === "empty") {
    await p.click("#build-layout");
    await button(p, "Hide Base").click();
  }
}
async function download(p, action) {
  const [file] = await Promise.all([p.waitForEvent("download", { timeout: 90000 }), action()]);
  const data = await readFile(await file.path());
  assert(data.length > 100, file.suggestedFilename());
  console.log("Checked", file.suggestedFilename(), data.length, "bytes");
  return data;
}
async function save(p, controls) {
  await ready(p);
  await p.click("#header-save");
  await p.locator('#header-save[data-state="saved"]').waitFor({ timeout: 90000 });
  await ready(p);
  await download(p, () => menu(p, "Download .form"));
  if (controls) {
    // A recovery checkpoint can briefly change the status back to Saving…
    const saved = p.locator('#header-save[data-state="saved"]');
    await saved.waitFor();
    await controls("save", "Saved in browser beside the disk button.", "#workspace-help", saved);
    assert.equal(await saved.count(), 1);
  }
}
async function reopen(p, name, controls) {
  await menu(p, "Open from Library");
  const project = button(p, "Open project " + name);
  await project.waitFor();
  if (controls) await controls("library", "The saved face and its project name in the library.", ".library-project-list li");
  await project.click();
  await p.locator("#project-message").filter({ hasText: /Opened/ }).waitFor({ state: "attached", timeout: 90000 });
  await ready(p);
  assert.match(await p.locator("#history-info").innerText(), /^0 undo/);
}

async function face(p, { overview, controls, model }) {
  await overview();
  await start(p, "Smiley", "sphere");
  const tip = text => p.locator(".first-strokes").filter({ hasText: text }).waitFor();
  await tip("two eyes");
  await controls("brushes", "Add, Subtract and Smooth in the Sculpt Brush panel.", "#sculpt-brush > summary", "#sculpt-brush .modes", "#more-brushes");
  const box = await p.locator("#viewport canvas").first().boundingBox();
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await expand(p.locator("#tool-settings"));
  for (let i = 0; i < 4; i++) await p.locator("#hardness").press("PageUp");
  await controls("hardness", "Hardness at 40% for two well-defined eyes.", p.locator('label[for="hardness"]').locator(".."), "#hardness");
  for (const dx of [-92, 92]) {
    await p.mouse.move(x + dx, y - 93);
    await p.mouse.down();
    await p.waitForTimeout(1250); // Duration of the held brush stroke.
    await p.mouse.up();
    await ready(p);
  }
  await tip("Choose Subtract");
  await model("clay-before", "Two raised eyes before carving the mouth.", 490, 486);
  const brushMenu = p.locator('[data-wheel="workspace"] .wheel-toggle');
  await brushMenu.click();
  await controls("canvas-tools", "The Add button opens Sculpt tools, including Subtract, Smooth, Paint, Tube and Boolean.", "#workspace-wheel-menu", brushMenu);
  await p.click('[data-wheel-option="subtract"]');
  assert.equal(await p.getAttribute("#subtract", "aria-pressed"), "true");
  await p.locator("#hardness").press("Home");
  await p.locator("#hardness").press("PageUp");
  await p.locator("#hardness").press("PageUp");
  await p.locator("#strength").press("PageDown");
  await p.mouse.move(x - 105, y + 42);
  await p.mouse.down();
  // Brush strength accumulates over time. Follow a two-second arc even on a fast GPU.
  for (let step = 1; step <= 42; step++) {
    const u = step / 21 - 1;
    await p.mouse.move(x + 105 * u, y + 103 - 61 * u * u);
    await p.waitForTimeout(50);
  }
  await p.mouse.up();
  await tip("Choose Smooth");
  await ready(p);
  await brushMenu.click();
  await p.click('[data-wheel-option="smooth"]');
  await p.locator("#viewport-brush-settings .choose-tools").waitFor();
  await p.keyboard.press("Escape");
  await p.mouse.move(x, y + 103);
  await p.mouse.down();
  for (let i = 1; i <= 9; i++) {
    await p.mouse.move(x + i * 4.5, y + 103 - i);
    await p.waitForTimeout(40);
  }
  await p.mouse.up();
  await tip("Adjust Brush size");
  await ready(p);
  await p.click("#active-tool");
  await controls("brush-size", "Smooth with Brush size and Strength above the active brush and layer.", "#viewport-brush-settings", "#active-tool");
  await p.locator("#viewport-brush-settings .tool-radius").press("ArrowLeft");
  await p.keyboard.press("Escape");
  await tip("Right-drag");
  await p.click("#flip-view");
  await tip("Try Undo");
  await p.click("#flip-view");
  await p.click("#undo");
  await tip("Save in this browser");
  await p.click("#redo");
  await ready(p);
  await controls("undo", "Undo and Redo in the header, with the camera controls below.", ".camera-bar", ".workspace-history");
  await save(p, controls);
  await tip("Open from Library");
  await reopen(p, "Smiley", controls);
  await p.locator(".first-strokes").waitFor({ state: "hidden" });
  await model("clay-after", "The saved face with a curved smile and a softened edge.", 718, 486);
  await p.click("#more-brushes");
  await controls("paint", "Paint Colour and Mask Paint in the expanded brush list.", "#sculpt-brush .modes");
}

async function install(p, { controls }) {
  await p.locator("#offline-status").filter({ hasText: "Ready offline" }).waitFor({ state: "attached" });
  await p.click("#project-menu-toggle");
  await p.locator("#install-app").waitFor();
  await controls("install-offline", "Install Centra Sculpt with Ready offline just below it.", "#install-app", "#offline-status");
  await controls("project-menu", "The Centra Sculpt menu with Install Centra Sculpt and Ready offline below Printer.", "#project-menu-toggle", "#project-menu");
}

export const lessons = { face, install };

const primitive = p => p.locator("#sidebar-tools > .primitive-panel");
async function expand(panel) {
  if (!await panel.evaluate(el => el.open)) await panel.locator(":scope > summary").click();
}
async function setField(input, value) {
  await input.fill(String(value));
  await input.press("Tab");
  assert(Math.abs(Number(await input.inputValue()) - value) < 1e-6, "Field refused " + value);
}
async function position(panel, ...xyz) {
  await expand(panel.locator(".primitive-transform:not(.array-panel)").first());
  for (const [index, value] of xyz.entries())
    await setField(panel.getByLabel("Primitive Position " + "XYZ"[index], { exact: true }), value);
}
async function evaluateModel(p) {
  await p.click('[data-surface-view="boolean"]');
  const info = p.locator("#composite-info");
  const timer = setInterval(() => {
    info.innerText({ timeout: 5000 }).then(text => console.log(text), () => {});
  }, 30000);
  try {
    await p.locator('#composite-info[data-busy="false"]').filter({ hasText: "Preview ready" }).waitFor({ timeout: 900000 });
  } finally {
    clearInterval(timer);
  }
  await ready(p);
}
async function prepare(p) {
  await p.click("#open-export");
  await p.selectOption("#export-format", "stl");
  await p.selectOption("#export-quality", "standard");
  await p.check("#export-actual-size");
}
// Check the downloaded mesh itself, including the frontmost faces of the raised letters.
function dimensions(data, expected) {
  const n = data.readUInt32LE(80);
  assert.equal(data.length, 84 + 50 * n);
  const lo = [Infinity, Infinity, Infinity], hi = lo.map(x => -x);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < 9; j++) {
      const v = data.readFloatLE(96 + 50 * i + j * 4);
      lo[j % 3] = Math.min(lo[j % 3], v);
      hi[j % 3] = Math.max(hi[j % 3], v);
    }
  }
  const size = hi.map((v, i) => v - lo[i]);
  console.log("STL XYZ (mm)", size);
  expected.forEach((v, i) => assert(Math.abs(v - size[i]) < 0.2, "Unexpected STL dimensions " + size));
}
async function unified(p, expected, controls, memory) {
  await prepare(p);
  if (memory) {
    await expand(p.locator("#export-advanced"));
    await p.selectOption("#export-memory", memory);
    await controls("export-memory", "Middle · 384 MiB selected under Export memory.", p.locator("#export-memory").locator(".."));
    await p.click("#export-advanced > summary");
  }
  if (!memory) {
    await controls("export", "STL, Standard quality and Actual size (1:1).", ".export-basics", ".export-sizing-row");
    await controls("scopes", "Choose Unified Boolean for a single mesh with the cuts applied.", "#export-boolean");
  }
  await p.click("#export-boolean");
  const outcome = p.locator('#export-download[href], #export-dialog p[role="alert"]');
  const timer = setInterval(() => {
    p.locator("#export-result").innerText({timeout: 5000}).then(text => console.log(text.slice(0, 240)), () => {});
  }, 30000);
  try {
    await outcome.first().waitFor({ timeout: 900000 });
  } finally {
    clearInterval(timer);
  }
  assert.equal(await p.locator("#export-download").isVisible(), true, await outcome.first().innerText());
  const info = p.locator(".prepared-export > details > summary");
  if (!memory) await controls("holder-export", "The holder download and Extra info below it.", "#export-download", ".prepared-export .export-part-heading p", info);
  await info.click();
  console.log(await p.innerText("#export-summary"));
  const report = p.locator("#print-panel");
  await expand(report);
  console.log(await report.innerText());
  const stl = await download(p, () => p.click("#export-download"));
  dimensions(stl, expected);
  return stl;
}
async function holder(p, { controls, model }) {
  await start(p, "Holder");
  await tool(p, "Primitives");
  const panel = primitive(p);
  const box = async (name, w, h, d, x, y) => {
    await button(panel, "Create new").click();
    await button(panel, "Box").click();
    for (const [field, v] of [["height", h], ["depth", d], ["width", w]])
      await setField(panel.getByLabel(field + " (mm)", { exact: true }), v);
    if (name === "Body") {
      await controls("primitives", "Box selected in the list of editable primitives.", ".primitive-modes", ".primitive-shapes");
      await controls("holder-body", "Box dimensions in millimetres before creating the body.", panel.locator(".primitive-heading"), panel.locator(".primitive-primary"));
    }
    await button(panel, "Create Box").click();
    await panel.locator(".primitive-bounds").filter({ hasText: [w, h, d].map(n => n.toFixed(2)).join(" × ") }).waitFor();
    const rename = p.getByRole("textbox", { name: /^Rename Parametric box/i }).last();
    await rename.fill(name);
    await rename.press("Enter");
    await button(p, name).waitFor();
    await position(panel, x, y, 0);
    if (name === "Left slot") await controls("slot", "The left cutter is 24 mm left of centre.", panel.locator(".primitive-bounds"), panel.locator(".primitive-transform fieldset").first());
  };
  await box("Body", 90, 20, 40, 0, 13);
  await box("Base plate", 110, 16, 50, 0, 4);
  await box("Left slot", 8, 22, 14, -24, 13);
  await box("Centre slot", 8, 22, 14, 0, 13);
  await box("Right slot", 8, 22, 14, 24, 13);
  await button(p, "Body").click();
  const array = panel.locator(".array-panel");
  await expand(array);
  await controls("arrays", "Linear repetition settings for the selected box.", array.locator("summary"), array.locator(".numeric-transform").first());
  await panel.locator(":scope > summary").click();
  const precision = p.locator("#measurement-precision");
  await expand(precision);
  await button(precision, "Selected dimensions").click();
  await controls("precision", "The selected body’s measurements and unit selector.", precision.locator('[role="status"]'), precision.getByText(/^Units/));
  await controls("layers", "The selected Body layer and its visibility and lock controls.", ".hierarchy-row.active");
  const booleans = p.locator("details.primitive-panel").filter({ hasText: "Live Boolean Shapes" }).first();
  await expand(booleans);
  const sources = ["Base plate", "Left slot", "Centre slot", "Right slot"];
  for (const [i, name] of sources.entries()) {
    await booleans.getByLabel("Boolean source operand").selectOption({ label: name });
    if (i === 1) await controls("booleans", "Left slot selected as the source for Subtract / Difference.", booleans.locator("summary").first(), button(booleans, "Subtract / Difference"), button(booleans, "Intersect"));
    await button(booleans, i ? "Subtract / Difference" : "Add / Union").click();
    await booleans.getByText((i + 1) + ". " + (i ? "difference" : "union") + ": " + name + " (enabled)", {exact: true}).waitFor();
  }
  for (const name of sources) await button(p, "Hide " + name).click();
  await p.keyboard.press("b");
  await evaluateModel(p);
  await controls("surface", "Boolean selected under Surface View.", "#surface-view-label", "#composition-mode", "#composite-info");
  await p.click("#fit-options");
  await p.click("#frame-selected");
  await model("holder-result", "The connected base and all three slot openings.", 746, 472);
  await save(p);
  const stl = await unified(p, [110, 27, 50], controls);
  await p.click("#close-export");
  await p.click('[data-surface-view="separate"]');
  await button(p, "Show Centre slot").click();
  await button(p, "Centre slot").click();
  await tool(p, "Primitives");
  await button(panel, "Edit selected").click();
  // An existing solid is rebuilt asynchronously. Wait for its physical bounds.
  const width = panel.getByLabel("width (mm)", { exact: true });
  await width.fill("12");
  await width.press("Tab");
  await panel.locator(".primitive-bounds").filter({ hasText: "12.00 × 22.00 × 14.00" }).waitFor();
  await panel.locator(":scope > summary").click();
  await button(p, "Hide Centre slot").click();
  await p.keyboard.press("b");
  await evaluateModel(p);
  await model("wide-slot", "The same holder with a wider opening in the middle.", 746, 472);
  return stl;
}
lessons.holder = holder;

async function housing(p, name, controls) {
  await start(p, name);
  if (controls) await controls("build", "Six tools in Build, from Primitives to References.", "#sidebar-tools");
  await tool(p, "Enclosure");
  const panel = p.locator(".enclosure-panel");
  await button(panel, "New enclosure").click();
  await panel.getByLabel("Name", { exact: true }).fill(name);
  const field = key => panel.locator('[data-enclosure-field="' + key + '"]');
  assert.equal(await panel.getByLabel("Lid style").inputValue(), "friction-fit");
  assert.equal(await panel.getByLabel("Live preview").isChecked(), true);
  assert.equal(await field("clearanceMm").inputValue(), "0.05");
  await setField(field("clearanceMm"), 0.3);
  const create = button(panel, "Create enclosure");
  await panel.locator(".enclosure-actions button:enabled").filter({ hasText: "Create enclosure" }).waitFor({timeout: 90000});
  assert.match(await panel.locator(".enclosure-dimensions").innerText(), /30 × 26 × 17 mm/);
  if (controls) {
    await controls("enclosures", "Inside size, walls and floor for the practice case.", panel.locator(".enclosure-body > .enclosure-section").first(), panel.locator(".enclosure-body > .enclosure-section").nth(1));
    await controls("lid", "Lift-off lid with 0.3 mm clearance per side and the outside base size.", panel.locator(".enclosure-body > .enclosure-section").last(), ".enclosure-dimensions");
    await controls("create-case", "The enabled Create enclosure button with Live preview on.", ".enclosure-body > .enclosure-actions");
  }
  await create.click({ timeout: 90000 });
  await panel.locator(".enclosure-status").filter({ hasText: "Enclosure updated" }).waitFor({ timeout: 900000 });
  await panel.locator(":scope > summary").click();
  await evaluateModel(p);
  await p.click("#frame-all");
}
async function enclosure(p, { controls, model }) {
  await housing(p, "Case", controls);
  await model("enclosure-result", "The closed case with a separate lid resting on the rim.", 676, 560);
  await tool(p, "Assembly");
  const check = p.locator('[data-assembly-action="pick-fit"]');
  await controls("assemblies", "Check fit in the Assembly panel.", p.locator(".assembly-panel:not(.enclosure-panel) > summary"), check);
  await check.click();
  await button(p, "Case Base").click();
  await button(p, "Case Lid").click();
  const card = p.locator(".assembly-fit-card");
  await button(card, "Dismiss").waitFor({ timeout: 90000 });
  console.log(await card.innerText());
  await controls("fit", "The two selected parts and their sampled fit report.", card);
  await button(card, "Dismiss").click({timeout: 480000});
  await evaluateModel(p);
  await save(p);
  await button(p, "Case Lid").click();
  await tool(p, "Primitives");
  const panel = primitive(p);
  await button(panel, "Edit selected").click();
  await position(panel, 45);
  await panel.locator(":scope > summary").click();
  await p.keyboard.press("b");
  await evaluateModel(p);
  await p.click("#frame-all");
  await model("enclosure-open", "The lid moved aside to reveal the hollow base and lip.", 798, 462);
  await p.click("#undo");
  await evaluateModel(p);
  await prepare(p);
  await controls("marked", "Marked printable parts prepares one STL per visible part.", "#export-marked-parts");
  await p.click("#export-marked-parts");
  const parts = p.locator("#export-part-downloads .export-part-download");
  await parts.nth(1).waitFor({timeout: 480000});
  assert.equal(await parts.count(), 2);
  await controls("parts", "Two prepared STL files with separate reports.", parts.first(), parts.last(), p.locator("#export-part-downloads .export-part-heading p").first(), p.locator("#export-part-downloads summary").last());
  for (const [part, size] of [["Base", [30, 17, 26]], ["Lid", [30, 7, 26]]]) {
    const link = p.locator('#export-part-downloads .export-part-download[aria-label*="' + part + '"]');
    dimensions(await download(p, () => link.click()), size);
  }
}

async function label(p, { controls, model }) {
  await housing(p, "Label");
  await p.click('[data-surface-view="separate"]');
  await button(p, "Label Lid").click();
  await button(p, "Hide lid").click();
  await button(p, "Show lid").waitFor();
  await button(p, "Show Label Lid").waitFor();
  await button(p, "Label Base").click();
  await tool(p, "Primitives");
  const panel = primitive(p);
  await button(panel, "Create new").click();
  await button(panel, "Text").click();
  const text = panel.getByLabel("Text", { exact: true });
  await text.fill("FORM");
  await text.press("Tab");
  await panel.getByLabel("Align", {exact:true}).selectOption("center");
  for (const [key, value] of [["letterHeight", 4], ["letterSpacing", 0.5], ["depth", 1.2]])
    await setField(panel.getByLabel(key + " (mm)", { exact: true }), value);
  await controls("text", "FORM centred with 4 mm letters, 0.5 mm spacing and 1.2 mm depth.", panel.locator(".primitive-dimensions"), panel.locator(".primitive-primary"));
  await button(panel, "Create Text · FORM").click();
  await panel.locator(".primitive-bounds").filter({hasText:"physical bounds"}).waitFor({timeout: 150000});
  await position(panel, 0, 0, 13.3);
  await controls("label-position", "The text centre sits 13.3 mm along the Z axis.", panel.locator(".primitive-bounds"), panel.locator(".primitive-transform fieldset").first());
  await panel.locator(":scope > summary").click();
  await p.keyboard.press("b");
  const settings = p.locator("details.preview-settings").filter({ has: p.locator("#composite-quality") });
  await expand(settings);
  await p.selectOption("#composite-quality", "128");
  await controls("preview-quality", "The composite quality cap set to 128³ · Balanced.", settings);
  await settings.locator("summary").click();
  await evaluateModel(p);
  console.log("Lettering preview ready");
  const lighting = p.locator("details.lighting-panel").filter({hasText: "Three-Point Lighting"}).first();
  await p.click("#studio-layout");
  await expand(lighting);
  await lighting.getByLabel("Three-Point Lighting", { exact: true }).check();
  const key = lighting.locator("details").filter({ hasText: "Key Light" }).first();
  await expand(key);
  const shadows = lighting.getByLabel("Key shadows · Cast shadows", {exact: true});
  await shadows.check();
  await controls("lighting", "Cast shadows enabled under Key Light.", key.locator("summary").first(), shadows.locator(".."));
  await lighting.locator(":scope > summary").click();
  await p.click("#frame-all");
  // Turn the front wall toward the reader and leave the corner controls outside the frame.
  const canvas = p.locator("#viewport canvas").first();
  const { x, y, width, height } = await canvas.boundingBox();
  await p.mouse.move(x + width / 2, y + height / 2);
  await p.mouse.down({ button: "right" });
  await p.mouse.move(x + width / 2 + 36, y + height / 2 - 9, { steps: 6 });
  await p.mouse.up({ button: "right" });
  await p.mouse.wheel(0, 200);
  await model("label-result", "Raised FORM lettering on the front wall under the Key light.", 630, 466);
  await save(p);
  await reopen(p, "Label");
  console.log("Reopened labelled case");
  await p.click('[data-surface-view="separate"]');
  await button(p, "Parametric text").click();
  await tool(p, "Primitives");
  await button(panel, "Edit selected").click();
  assert.equal(await text.inputValue(), "FORM");
  await panel.locator(":scope > summary").click();
  await p.click("#studio-layout");
  await expand(lighting);
  assert(await shadows.isChecked());
  await lighting.locator(":scope > summary").click();
  console.log("Checked editable text and lighting");
  const stl = await unified(p, [30, 17, 26.9], controls, "384");
  await p.click("#close-export");
  await tool(p, "Primitives");
  await button(panel, "Edit selected").click();
  for (const word of ["LOOT", "BITS"]) {
    await text.fill(word);
    await text.press("Tab");
    const bounds = panel.locator(".primitive-bounds").filter({ hasText: word });
    await bounds.waitFor();
    console.log(await bounds.innerText());
  }
  return stl;
}
async function plate(p, { controls }) {
  await housing(p, "Case");
  await p.click("#open-export");
  await p.selectOption("#export-format", "3mf");
  await p.click("#export");
  await p.locator("#plate-download").waitFor({ timeout: 180000 });
  const faces = await p.locator("#plate-orientations select").evaluateAll(items =>
    items.map(item => item.selectedOptions[0].textContent));
  assert.deepEqual(faces, ["Auto · Base upright", "Auto · Lid exterior down"]);
  await controls("plate-faces", "The bed face choices for Case Base and Case Lid with a print report for each part.", "#plate-orientations");
  const lid = p.getByLabel("Case Lid bed face");
  const contact = async () => {
    await p.locator("#plate-download[href]").waitFor();
    const info = await p.locator(".plate-part").filter({ has: lid }).locator("span").innerText();
    return Number(info.match(/([\d.]+) mm² contact/)[1]);
  };
  const flat = await contact();
  await lid.selectOption({ label: "Opposite of automatic" });
  const lip = await contact();
  console.log("Lid contact in mm²", { flat, lip });
  assert(Math.abs(flat - 713) < 5 && Math.abs(lip - 186) < 5, "Review the case lesson’s contact estimates");
  await lid.selectOption({ label: "Auto · Lid exterior down" });
  assert.equal(await contact(), flat);
  await download(p, () => p.click("#plate-download"));
}

async function inspect(p, { controls }) {
  await housing(p, "Case");
  const before = await p.locator("#history-info").textContent();
  await tool(p, "Assembly");
  const panel = p.locator("#visual-inspection");
  await expand(panel);
  const field = name => panel.locator('[name="' + name + '"]');
  await field("id").selectOption({ label: "Case Base" });
  await field("mode").selectOption("section");
  await field("otherId").selectOption({ label: "Case Lid" });
  await field("axis").selectOption("z");
  await setField(field("position"), 50);
  await button(panel, "Run inspection").click();
  await panel.getByRole("status").filter({ hasText: /samples · Z =/ }).waitFor({ timeout: 120000 });
  await controls("case-section", "Section across Case Base and Case Lid at 50% along Z, with a key for both objects and any overlap.", ".inspection-fields", ".inspection-key");
  await p.click("#close-inspection");
  await p.click("#open-export");
  const profiles = p.locator("#manufacturing-profiles");
  await expand(profiles);
  await profiles.getByLabel("Object or part").selectOption({ label: "Case Base" });
  await profiles.getByLabel("Check fit against").selectOption({ label: "Case Lid" });
  await button(profiles, "Inspect model").click();
  const status = profiles.getByRole("status");
  await status.filter({ hasText: "Sampled at" }).waitFor({ timeout: 120000 });
  const results = profiles.getByRole("region", { name: "Manufacturing results" });
  const differences = results.locator("details").first();
  console.log(await results.innerText());
  assert.match(await differences.innerText(), /Lid fit/i);
  await controls("case-profiles", "The same lid clearance compared against the FDM and resin example limits.", status, differences);
  await p.click("#close-export");
  assert.equal(await p.locator("#history-info").textContent(), before);
}

async function recovery(p, { controls }) {
  await start(p, "Smiley", "sphere");
  await p.locator("#viewport > canvas").first().click();
  await p.locator("#history-info").filter({ hasText: "1 undo" }).waitFor({ state: "attached" });
  await p.locator("#header-save[data-state=autosaved]").waitFor();
  await p.reload({ waitUntil: "domcontentloaded" });
  await ready(p);
  const panel = p.locator("#recovery-available");
  await panel.waitFor();
  await expand(panel);
  assert.match(await p.locator("#recovery-selection option:checked").innerText(), /Smiley/);
  await p.click("#restore-recovery");
  await controls("restore-checkpoint", "Smiley recovery checkpoint, restore arrow and confirmation to replace the open project.", ".recovery-panel > label", panel);
  await p.click("#cancel-recovery-action");
  await p.click("#restore-recovery");
  await p.click("#confirm-recovery");
  await p.locator("#project-message").filter({ hasText: "Recovery restored." }).waitFor({ state: "attached" });
  assert.match(await p.locator("#history-info").textContent(), /^0 undo/);
  await download(p, () => menu(p, "Download .form"));
}

Object.assign(lessons, { enclosure, label, plate, inspect, recovery });
