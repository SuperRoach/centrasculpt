import assert from "node:assert/strict";
import test from "node:test";
import { websiteEditingPreferences } from "../work/test-build/website-editing.mjs";

function fixture() {
  const data = new Map([["centra.agent.editing-choice", "edit"]]);
  const storage = {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: (key) => data.delete(key),
  };
  return { data, storage, prefs: websiteEditingPreferences(storage) };
}

test("website editing is opt-in per assistant type and ignores development and malformed choices", () => {
  const { prefs, data } = fixture();
  assert.equal(prefs.snapshot().size, 0);
  assert.equal(prefs.save("Codex 1", "direct"), false);
  assert.equal(prefs.save("Codex", "direct"), true);
  assert.equal(prefs.save("Claude Desktop", "review"), true);
  assert.equal(prefs.save("Other MCP", "review"), true);
  assert.equal(prefs.save("Other MCP"), true);
  const choices = prefs.snapshot();
  assert.equal(prefs.restore(choices, "Codex"), "direct");
  assert.equal(prefs.restore(choices, "Claude Desktop"), "review");
  assert.equal(prefs.restore(choices, "Other MCP"), undefined);
  assert.deepEqual([...data.values()], ["edit", "direct", "review"]);
  for (const key of data.keys()) data.set(key, "true");
  assert.equal(prefs.snapshot().size, 0);
});

test("pairing cannot restore a choice added, removed or changed in another tab", () => {
  const { prefs, storage } = fixture();
  const other = websiteEditingPreferences(storage);
  prefs.save("Codex", "review");
  prefs.save("Claude Desktop", "direct");
  const shown = prefs.snapshot();
  other.save("Other MCP", "direct");
  other.save("Codex", "direct");
  other.save("Claude Desktop");
  for (const label of ["Codex", "Claude Desktop", "Other MCP"]) {
    assert.equal(prefs.restore(shown, label), undefined);
  }
  assert.equal(prefs.restore(prefs.snapshot(), "Codex"), "direct");
});

test("storage failures never turn on editing or restore a choice that failed to clear", () => {
  const { prefs, storage } = fixture();
  assert.equal(websiteEditingPreferences().snapshot().size, 0);
  const denied = () => {
    throw new Error("Blocked");
  };
  prefs.save("Codex", "direct");
  const shown = prefs.snapshot();
  storage.removeItem = storage.setItem = denied;
  assert.equal(prefs.save("Codex"), false);
  assert.equal(prefs.restore(shown, "Codex"), undefined);
  assert.equal(prefs.save("Codex", "review"), false);
  storage.getItem = denied;
  assert.equal(websiteEditingPreferences(storage).snapshot().size, 0);
});
