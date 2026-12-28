import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

// The installed client is a lazy browser module. No privileged Node code,
// session file, development discovery or assistant credentials may ship.
export async function checkConnectorAssets(token) {
  const dir = "dist/assets";
  const files = (await readdir(dir)).filter((f) => f.endsWith(".js"));
  assert.ok(files.length);
  let transport = 0;
  for (const file of files) {
    const source = await readFile(join(dir, file), "utf8");
    for (const marker of [
      "__centra_agent",
      "centra-agent",
      "Local agent access (development)",
      "centra.agent.editing-choice",
      "@modelcontextprotocol",
      "active.json",
      "X-Centra-Agent-Client",
      "node:child_process",
      "node:net",
      "node:http",
    ]) {
      assert(
        !source.includes(marker),
        `Unexpected server or development code in ${file}: ${marker}`,
      );
    }
    if (token) assert(!source.includes(token), "Temporary development credential in web asset");
    if (source.includes("127.0.0.1:43126/mcp")) {
      assert.match(
        file,
        /^agent-browser-/,
        "only the lazy editor module includes the pairing endpoint",
      );
      transport++;
    }
  }
  assert.equal(transport, 1);
  return files.length;
}
