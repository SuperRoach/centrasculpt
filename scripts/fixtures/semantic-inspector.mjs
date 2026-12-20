import assert from "node:assert/strict";

export async function verifyLayerInspector(reopened, project) {
  const base = project.layerStack.layers.find((l) => l.assemblyPart?.enclosure?.role === "base");
  const mounting = base.assemblyPart.enclosure.features.find(
    (f) => f.definition.kind === "mounting",
  );
  const [postId, boreId] = mounting.sourceIds;
  // Library import generates new IDs. Select the distinct visible names in
  // this fixture, then confirm the inferred roles and links in the panel.
  const layerTitle = (id) =>
    reopened
      .locator(".hierarchy-palette .hierarchy-name")
      .and(reopened.getByTitle(project.layerStack.get(id).name, { exact: true }));
  await layerTitle(postId).click();
  const inspector = reopened.locator("#layer-semantics");
  await inspector.locator(":scope > summary").click();
  const meaning = inspector.getByRole("region", { name: "Layer meaning" });
  await meaning.getByText(/· mounting post$/).waitFor();
  const links = meaning.locator("details");
  if (!(await links.evaluate((el) => el.open))) await links.locator("summary").click();
  const linkText = await links.textContent();
  for (const expected of [
    /aligned with Mounting hole 1/,
    /supports Raspberry Pi 4 Model B/,
    /attached to .*Base/,
    / cuts /,
  ])
    assert.match(linkText, expected);
  const customRole = inspector.getByLabel("Custom role");
  const purpose = inspector.getByLabel("Custom purpose");
  const setIntent = inspector.getByRole("button", { name: "Set intent" });
  const clearIntent = inspector.getByRole("button", { name: "Clear intent" });
  const custom = "Keep the board level at its first mounting hole";
  assert(await clearIntent.isDisabled());
  await customRole.selectOption("support");
  assert(await setIntent.isDisabled());
  await purpose.fill(custom);
  await setIntent.click();
  await meaning.getByText(custom, { exact: true }).waitFor();
  assert(await setIntent.isDisabled());
  await purpose.fill("Draft for this revision only");
  await reopened.locator("#undo").click();
  await inspector.getByText(/Current intent reloaded/).waitFor();
  assert.equal(await purpose.inputValue(), "");
  assert(await clearIntent.isDisabled());
  await reopened.locator("#redo").click();
  await meaning.getByText(custom, { exact: true }).waitFor();
  assert.equal(await customRole.inputValue(), "support");
  await layerTitle(boreId).click();
  await meaning.getByText(/· mounting bore$/).waitFor();
  assert.equal(await purpose.inputValue(), "");
  await layerTitle(postId).click();
  await meaning.getByText(custom, { exact: true }).waitFor();
  await clearIntent.click();
  await inspector.getByText("Custom intent cleared.").waitFor();
  assert.equal(await purpose.inputValue(), "");
  assert(await meaning.getByText(/· mounting post$/).isVisible());
}
