import { execFileSync } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { protocols } from "./agent-protocol.mjs";
import { discoveryFile, readSession } from "./agent-session.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
function git(...args) {
  try {
    return execFileSync("git", args, {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
}
export const checkout = {
  root,
  commit: git("rev-parse", "--short", "HEAD") || null,
  branch: git("branch", "--show-current") || null,
};
export { protocols };

export function negotiate(session) {
  // Pre-versioning sessions may implement /status or only /call.
  if (session.protocols === undefined) return null;
  const version = protocols.find(
    (v) => Array.isArray(session.protocols) && session.protocols.includes(v),
  );
  if (!version)
    throw new Error(
      "No shared Pliant bridge protocol. Restart dev:agent and MCP from the same checkout.",
    );
  return version;
}

// Only discover linked worktrees on explicit status inquiries. Test overrides
// and adapters launched with a fixed session file stay isolated.
export async function discover(explicitPath) {
  if (explicitPath) return [];
  const pointers = new Set([discoveryFile]);
  if (!process.env.CENTRA_AGENT_DISCOVERY_FILE) {
    for (const entry of git("worktree", "list", "--porcelain", "-z").split("\0")) {
      if (entry.startsWith("worktree "))
        pointers.add(join(entry.slice(9), "work", "agent-session.json"));
    }
  }
  const files = new Set();
  for (const pointer of pointers) {
    const directory = pointer + ".instances";
    const entries = await readdir(directory).catch(() => []);
    for (const path of [
      pointer,
      ...entries.filter((e) => e.endsWith(".json")).map((e) => join(directory, e)),
    ]) {
      try {
        const { sessionFile } = JSON.parse(await readFile(path, "utf8"));
        if (typeof sessionFile === "string") files.add(sessionFile);
      } catch {
        /* Removed, incomplete or absent pointer. */
      }
    }
  }
  const found = [];
  for (const path of files) {
    try {
      const s = await readSession(path);
      if (!s.sessionId) continue;
      if (s.pid) process.kill(s.pid, 0);
      found.push({ path, info: sessionInfo(s) });
    } catch {
      /* A stopped bridge can leave a stale pointer. */
    }
  }
  return found;
}
export function sessionInfo(s) {
  return {
    sessionId: s.sessionId,
    origin: s.origin,
    checkout: s.checkout ?? null,
    protocols: s.protocols ?? null,
    buildVersion: s.buildVersion,
  };
}
