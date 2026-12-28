import assert from "node:assert/strict";
import test from "node:test";
import { strFromU8, unzipSync } from "fflate";
import { claudeExtension } from "../extension.mjs";
import { clientConfig, helperName, labels } from "../setup.mjs";

test("copy settings preserve spaces and pass one label as one argument", () => {
  for (const command of [
    "C:\\Users\\Sample Name\\Programs\\Pliant Connector\\pliant-mcp.exe",
    "/Applications/Pliant Connector.app/Contents/Resources/pliant-mcp",
    "/opt/Pliant Connector/resources/pliant-mcp",
  ]) {
    for (const label of labels) {
      const config = JSON.parse(clientConfig(command, label));
      assert.deepEqual(config.mcpServers.pliant, { command, args: [label] });
    }
  }
  assert.throws(() => clientConfig("command", "unrecognised"));
});

test("Claude bundle contains only the platform helper and a static manifest", () => {
  for (const platform of ["win32", "darwin", "linux"]) {
    const sample = new Uint8Array([0, 1, 2, 3]);
    const zip = unzipSync(claudeExtension(sample, "1.2.3", platform));
    const entry = "server/" + helperName(platform);
    assert.deepEqual(Object.keys(zip).sort(), ["manifest.json", entry]);
    assert.deepEqual(zip[entry], sample);
    const manifest = JSON.parse(strFromU8(zip["manifest.json"]));
    assert.deepEqual(manifest.compatibility.platforms, [platform]);
    assert.equal(manifest.version, "1.2.3");
    assert.equal(manifest.server.entry_point, entry);
    assert.deepEqual(manifest.server.mcp_config, {
      command: "${__dirname}/" + entry,
      args: ["Claude Desktop"],
    });
  }
});
