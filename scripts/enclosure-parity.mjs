// Run after the bounded component MCP smoke. The only input is its generated fixture.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { inspectFit } from "../work/test-build/assembly.mjs";
import { suggestEnclosure } from "../work/test-build/enclosure-sizing.mjs";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { openSculptProject, saveSculptProject } from "../work/test-build/project.mjs";

const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const decode = (bytes) => openSculptProject(Uint8Array.from(bytes).buffer);
const sizeArgs = (baseId, componentIds, p) => ({
  baseId,
  componentIds,
  parameters: { ...p, innerWidthMm: 104 },
  keep: ["innerWidthMm"],
  marginMm: 2,
});
async function seed(output) {
  const editor = new IndependentLayers(
    decode(await readFile(join(output, "electronics-enclosure.form"))),
  );
  try {
    const base = editor.project.layerStack.layers.find(
      (l) => l.assemblyPart?.enclosure?.role === "base",
    );
    assert(base.assemblyPart.enclosure.features[0].definition.association);
    const { ids } = editor.sculptRegions(
      base.id,
      ["-X", "+X"].map((face) => ({
        face,
        name: "Grip " + face,
        sizeMm: 12,
        resolution: 128,
        operation: "difference",
      })),
      { expectedRevision: editor.modellingRevision },
    );
    for (const id of ids) {
      editor.select(id);
      editor.beginStroke();
      for (let i = -5; i <= 5; i++)
        editor.applyStrokeLocal({ x: 0, y: i * 0.15, z: 0 }, 0.32, "add", 1, 1 / 90, 0.5);
      assert(editor.finishStroke());
      while (editor.runtime(id).mesher.pendingChunks) editor.runtime(id).rebuild();
    }
    editor.select(base.id);
    const file = join(output, "populated.form");
    await writeFile(file, new Uint8Array(saveSculptProject(editor.project)));
    return {
      file,
      sizes: suggestEnclosure(
        editor,
        sizeArgs(
          base.id,
          editor.display.components.map((r) => r.id),
          base.assemblyPart.enclosure.parameters,
        ),
      ),
    };
  } finally {
    editor.dispose();
  }
}

// Library import deliberately remaps IDs. Canonicalise by ordered layer, modifier
// and reference index only between imports. Compare real IDs within each session.
async function snapshot(output, file) {
  const bytes = await readFile(join(output, file));
  decode(bytes);
  const end = 16 + bytes.readUInt32LE(12);
  const {
    layers,
    displayPreferences: { components },
    hierarchy,
  } = JSON.parse(bytes.toString("utf8", 16, end));
  const identities = layers
    .flatMap((l) => [l.id, ...(l.booleanModifiers ?? []).map((m) => m.id)])
    .concat(components.map((c) => c.id));
  const ids = new Map(identities.map((id, i) => [id, "id-" + i]));
  assert.equal(ids.size, identities.length);
  const fields = layers
    .filter((l) => l.detail)
    .map((l) => {
      assert(l.voxelCount > 0);
      const from = end + 4 * l.voxelOffset;
      return hash(bytes.subarray(from, from + 4 * l.voxelCount));
    });
  assert.equal(fields.length, 2);
  const graph = JSON.parse(
    JSON.stringify(
      { layers, components, hierarchy, fields },
      (_, v) => ids.get(v) ?? (typeof v === "number" ? +v.toFixed(9) : v),
    ),
  );
  return { graph, identities, fields };
}
const intent = (s) =>
  s.graph.layers.find((l) => l.assemblyPart?.enclosure?.role === "base").assemblyPart.enclosure;
function stable(before, after) {
  assert.deepEqual(after.identities, before.identities);
  assert.deepEqual(after.fields, before.fields);
  assert.deepEqual(
    intent(after).features.map((f) => f.sourceIds),
    intent(before).features.map((f) => f.sourceIds),
  );
  assert.deepEqual(
    intent(after).features.at(-1).definition.association.printableIds,
    intent(before).features.at(-1).definition.association.printableIds,
  );
}
const moves = [
  ["pi4", 0, 1],
  ["devkit", 2, -16],
  ["tactile", 0, 2],
];
export async function desktopParity({ page, output, openNative, save, scenario, report }) {
  const { file, sizes } = await seed(output);
  const ui = (name) => page.getByRole("button", { name, exact: true });
  const panel = page.locator(".enclosure-panel");
  const width = panel.locator('[data-enclosure-field="innerWidthMm"]');
  const checkpoint = async (label, reopen = false) => {
    const name = "desktop-" + label + ".form";
    await save(name, reopen);
    return snapshot(output, name);
  };
  let initial, revised, final;
  const scripts = (await readdir("dist/assets")).filter((file) => file.endsWith(".js"));
  assert.ok(scripts.length);
  for (const file of scripts) {
    const js = await readFile(join("dist/assets", file), "utf8");
    assert.doesNotMatch(
      js,
      /__centra_agent|centra-agent|propose_enclosure|suggest_enclosure|apply_approved_proposal|capture_enclosure_preview|@modelcontextprotocol|Local agent access \(development\)/,
    );
  }
  report.productionAssets = scripts.length;
  assert.equal(await page.locator("#local-agent-panel").count(), 0);
  await scenario(
    "Desktop guide sizes populated references, preserves overrides and cancels",
    async () => {
      await openNative(file);
      initial = await checkpoint("initial");
      await page.click("#build-layout");
      await page.locator(".build-shortcuts").getByText("Enclosure").click();
      await panel.getByText("Guide me through an enclosure").click();
      await panel.getByText("Size from components", { exact: true }).click();
      const suggest = async () => {
        await width.fill("104");
        await panel.getByLabel("Margin (mm)", { exact: true }).fill("2");
        assert(
          await panel.locator(".enclosure-sizing").getByLabel("Width", { exact: true }).isChecked(),
        );
        await ui("Use suggested sizes").click();
        for (const key of ["innerWidthMm", "innerHeightMm", "innerDepthMm"])
          assert.equal(
            Number(await panel.locator(`[data-enclosure-field="${key}"]`).inputValue()),
            sizes.parameters[key],
            key,
          );
        await panel
          .locator(".enclosure-actions button:enabled")
          .filter({ hasText: "Apply changes" })
          .waitFor();
      };
      await suggest();
      await panel.getByText("Frame preview", { exact: true }).click();
      await panel.getByText("How the size was calculated", { exact: true }).click();
      await panel.locator(".enclosure-sizing").scrollIntoViewIfNeeded();
      assert(
        await panel
          .locator(".enclosure-sizing")
          .evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
      );
      await page.screenshot({ path: join(output, "suggestion.png") });
      await panel.locator(".enclosure-cancel").click();
      assert.deepEqual(await checkpoint("cancel"), initial);
      await suggest();
    },
  );
  await scenario("Desktop revision, Undo and Redo with populated grips", async () => {
    await panel.locator(".enclosure-actions button").filter({ hasText: "Apply changes" }).click();
    // The printable assembly reconstruction can be slow. Stop only after the
    // revision has committed, then prove that cancellation preserved the edit.
    const status = panel.locator(".enclosure-status");
    await status.filter({ hasText: /Enclosure updated|Changes applied/ }).waitFor();
    const stop = panel.getByText("Stop view update · keep changes", { exact: true });
    report.viewStopped = await stop.isVisible();
    if (report.viewStopped) await stop.click();
    await status
      .filter({ hasText: /Enclosure updated|Changes applied. (You can undo|View update stopped)/ })
      .waitFor({ timeout: 180000 });
    revised = await checkpoint("revised");
    stable(initial, revised);
    assert.deepEqual(intent(revised).parameters, sizes.parameters);
    await page.click("#undo");
    assert.deepEqual(await checkpoint("undo"), initial);
    await page.click("#redo");
    assert.deepEqual(await checkpoint("redo"), revised);
  });
  await scenario(
    "Desktop refits posts, three openings and captured button, then reopens",
    async () => {
      await page.locator(".build-shortcuts").getByText("Components").click();
      const components = page.locator("#component-panel");
      const action = (name) => components.getByRole("button", { name, exact: true });
      const notice = (hasText) =>
        components.getByRole("status").filter({ hasText }).waitFor({ timeout: 180000 });
      async function refit(feature) {
        await action("Preview updated " + feature).click();
        await notice(/Showing/);
        await action("Apply updated " + feature).click();
        await notice(/Attachment applied/);
      }
      for (const [index, [preset, axis, value]] of moves.entries()) {
        console.log("Refitting", preset);
        await components.getByLabel("Project component").selectOption({ index });
        await components.getByLabel(`Position ${"XYZ"[axis]} (mm)`).fill(String(value));
        await action("Apply placement").click();
        if (!index) await refit("posts");
        await refit("opening");
      }
      final = await checkpoint("final", true);
      stable(initial, final);
      assert.deepEqual((await checkpoint("reopen")).graph, final.graph);
      const project = decode(await readFile(join(output, "desktop-final.form")));
      const part = (role) =>
        project.layerStack.layers.find((l) => l.assemblyPart?.enclosure?.role === role).id;
      report.fit = await inspectFit(
        project.layerStack,
        part("base"),
        part("lid"),
        sizes.millimetresPerModelUnit,
      );
      report.sizing = sizes;
      report.grips = final.fields;
    },
  );
}

export async function agentParity({
  page,
  output,
  openNative,
  save,
  scenario,
  report,
  call,
  scene,
  ok,
  inspect,
  stage,
  apply,
  showAgent,
  closeAgent,
  editing,
  change,
  button,
  reconnect,
}) {
  const checkpoint = async (label, reopen = false) => {
    const file = "agent-" + label + ".form";
    await save(file, reopen);
    const state = await snapshot(output, file);
    const desktop = await snapshot(output, "desktop-" + label + ".form");
    assert.deepEqual(state.graph, desktop.graph, "Desktop and MCP disagree at " + label);
    return state;
  };
  const connect = async () => {
    await showAgent();
    await button("Approve connection").click();
    await page.locator('#local-agent-panel[data-state="connected"]').waitFor({ state: "attached" });
  };
  const enable = async () => {
    await editing();
    await page.getByRole("checkbox", { name: "Remember editing choice on this browser" }).uncheck();
  };
  const approve = async (proposal) => {
    await showAgent();
    await button("Approve this exact plan").click();
    return proposal.id;
  };
  const refused = async (proposalId) => {
    const result = await call("apply_approved_proposal", { proposalId });
    assert.equal(result.ok, false, JSON.stringify(result.error));
  };
  const history = async (name) =>
    ok(await call(name, { expectedRevision: (await scene()).revision }));
  let initial, revised, final, recipe, pair;
  await scenario(
    "Read-only housing estimate and refusal of writes on the populated project",
    async () => {
      await openNative(join(output, "populated.form"));
      initial = await checkpoint("initial");
      await connect();
      const inventory = ok(await call("get_capabilities")).value;
      assert(inventory.tools.includes("suggest_enclosure"));
      const status = await scene();
      assert.equal(status.value.capacity.detailLayers, 2);
      assert.equal(status.value.enclosurePreview.pending, false);
      const records = (await inspect()).value.references;
      pair = {
        baseId: records[0].hostId,
        lidId: ok(await call("list_objects")).value.find(
          (l) => l.name === "Electronics validation Lid",
        ).id,
      };
      const p = ok(await call("inspect_enclosure", pair)).value.parameters;
      const args = sizeArgs(
        pair.baseId,
        records.map((r) => r.id),
        p,
      );
      const sizing = ok(
        await call("suggest_enclosure", { expectedRevision: status.revision, ...args }),
      ).value;
      assert.deepEqual(
        sizing.parameters,
        intent(await snapshot(output, "desktop-revised.form")).parameters,
      );
      assert(sizing.current.issues.some((v) => v.includes("overlap")));
      recipe = { type: "update", ...pair, parameters: sizing.parameters };
      assert.equal((await stage(recipe)).ok, false);
      assert.equal((await scene()).revision, status.revision);
      report.sizing = sizing;
      await enable();
    },
  );
  await scenario(
    "Pending desktop draft, cancellation, stale revision, permission downgrade and revocation",
    async () => {
      await closeAgent();
      await page.click("#build-layout");
      await page.locator(".build-shortcuts").getByText("Enclosure").click();
      const panel = page.locator(".enclosure-panel");
      const width = panel.locator('[data-enclosure-field="innerWidthMm"]');
      await width.fill("102");
      const status = await scene();
      assert(status.value.enclosurePreview.pending);
      const busy = await stage(recipe, status.revision);
      assert.equal(busy.error.code, "busy");
      assert.equal(await width.inputValue(), "102");
      assert.equal((await scene()).revision, status.revision);
      await panel.locator(".enclosure-cancel").click();
      await panel.locator(":scope > summary").click();
      assert.equal((await scene()).value.enclosurePreview.pending, false);
      const cancel = ok(await stage(recipe)).value;
      ok(await call("cancel_proposal", { proposalId: cancel.id }));
      await refused(cancel.id);
      const stale = ok(await stage(recipe)).value;
      await approve(stale);
      const original = (await inspect()).value.references[0];
      ok(
        await change({
          type: "place",
          componentId: original.id,
          hostId: pair.baseId,
          positionMm: [-1, 0, 0],
          rotation: original.rotation,
          gapMm: original.gapMm,
        }),
      );
      await refused(stale.id);
      await history("undo");
      assert.equal((await stage(recipe, stale.expectedRevision)).error.code, "revision_conflict");
      const downgrade = await approve(ok(await stage(recipe)).value);
      await page
        .getByRole("checkbox", { name: "Allow editing (includes Undo)", exact: true })
        .uncheck();
      await page.getByText("Connected · read-only", { exact: true }).waitFor();
      await refused(downgrade);
      await enable();
      await refused(downgrade);
      const revoked = await approve(ok(await stage(recipe)).value);
      await button("Revoke access").click();
      await refused(revoked);
      await connect();
      await enable();
      await refused(revoked);
      assert.deepEqual(await checkpoint("cancel"), initial);
    },
  );
  await scenario("Approved dimension revision, exact operation order, Undo and Redo", async () => {
    const proposal = ok(await stage(recipe)).value;
    assert.equal(proposal.preflight.free, 4);
    const capture = ok(
      await call("capture_enclosure_preview", {
        proposalId: proposal.id,
        expectedRevision: proposal.expectedRevision,
        mode: "technical",
      }),
    );
    report.preview = capture.value;
    await refused(proposal.id);
    const committed = await apply(proposal);
    const revision = (await scene()).revision;
    const retry = ok(await call("apply_approved_proposal", { proposalId: proposal.id }));
    assert.equal(retry.revision, committed.revision);
    assert.equal((await scene()).revision, revision, "A retry must not apply the proposal twice");
    revised = await checkpoint("revised");
    stable(initial, revised);
    await history("undo");
    assert.deepEqual(await checkpoint("undo"), initial);
    await history("redo");
    assert.deepEqual(await checkpoint("redo"), revised);
  });
  await scenario(
    "Approved board and opening refits, native reopen, disconnected and reapproved clients",
    async () => {
      const records = (await inspect()).value.references;
      for (const [preset, axis, value] of moves) {
        const { id, hostId, positionMm, rotation, gapMm } = records.find(
          (r) => r.preset === preset,
        );
        positionMm[axis] = value;
        ok(await change({ type: "place", componentId: id, hostId, positionMm, rotation, gapMm }));
        const before = (await inspect(id)).value;
        for (const feature of [...before.mountings, ...before.openings]) {
          assert(feature.stale);
          const refit = {
            type: "component-update",
            ...pair,
            componentId: id,
            attachmentId: feature.attachmentId,
          };
          await apply(ok(await stage(refit)).value);
        }
        const after = (await inspect(id)).value;
        assert([...after.openings, ...after.mountings].every((f) => !f.stale));
      }
      const pending = await approve(ok(await stage(recipe)).value);
      final = await checkpoint("final", true);
      stable(initial, final);
      await connect();
      await refused(pending);
      await enable();
      await refused(pending);
      const opened = await inspect();
      assert([...opened.value.mountings, ...opened.value.openings].every((f) => !f.stale));
      const newPair = {
        baseId: opened.value.references[0].hostId,
        lidId: ok(await call("list_objects")).value.find(
          (l) => l.name === "Electronics validation Lid",
        ).id,
      };
      const abandoned = await approve(ok(await stage({ ...recipe, ...newPair })).value);
      await reconnect();
      assert.equal((await call("scene_summary")).ok, false);
      await connect();
      await enable();
      await refused(abandoned);
      assert.deepEqual(await inspect(), opened);
      const reopened = await checkpoint("reopen");
      assert.deepEqual(reopened.graph, final.graph);
      report.grips = final.fields;
      report.compared = ["initial", "cancel", "revised", "undo", "redo", "final", "reopen"];
    },
  );
}
