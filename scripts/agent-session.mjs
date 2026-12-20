import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

// Stable discovery contains only a pointer; authentication stays temporary.
export const discoveryFile =
  process.env.CENTRA_AGENT_DISCOVERY_FILE ??
  fileURLToPath(new URL("../work/agent-session.json", import.meta.url));
export async function publishSession(sessionFile, destination = discoveryFile) {
  await mkdir(dirname(destination), { recursive: true });
  const directory = destination + ".instances";
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const entry = directory + "/" + randomUUID() + ".json";
  const temporary = entry + ".tmp";
  await writeFile(temporary, JSON.stringify({ sessionFile }), { mode: 0o600 });
  await rename(temporary, destination);
  await writeFile(entry, JSON.stringify({ sessionFile }), { mode: 0o600 });
  return async () => {
    await rm(entry, { force: true });
    try {
      if (JSON.parse(await readFile(destination, "utf8")).sessionFile === sessionFile)
        await rm(destination, { force: true });
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  };
}
export async function readSession(explicitPath, discovery = discoveryFile) {
  const path = explicitPath ?? JSON.parse(await readFile(discovery, "utf8")).sessionFile;
  const session = JSON.parse(await readFile(path, "utf8"));
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(session.url) || typeof session.token !== "string")
    throw new Error("Invalid local agent session; start dev:agent again.");
  return session;
}
