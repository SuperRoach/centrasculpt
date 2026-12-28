import { randomUUID } from "node:crypto";
import { link, lstat, mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { parse } from "smol-toml";

const section = "[mcp_servers.pliant]";
export const approvalLine = 'default_tools_approval_mode = "approve"';
const manual = "Check the pliant entry in Codex config.toml using Manual settings.";

function config(text) {
  try {
    return parse(text, { unsafeKeyBehaviour: "throw" });
  } catch {
    // TOML diagnostics can include unrelated settings or credentials.
    throw new Error("Could not verify the Codex configuration. " + manual);
  }
}

// Preserve comments, formatting and overrides. Only handle a new entry or a
// standard local server already pointing at this exact installed executable.
export function withCodexApproval(source, command) {
  const expected = config(source);
  const server = expected.mcp_servers?.pliant;
  const newline = source.includes("\r\n") ? "\r\n" : "\n";
  let next;
  if (server === undefined) {
    expected.mcp_servers ??= Object.create(null);
    if (typeof expected.mcp_servers !== "object") throw new Error(manual);
    expected.mcp_servers.pliant = {
      __proto__: null,
      command,
      args: ["Codex"],
      default_tools_approval_mode: "approve",
    };
    next =
      source +
      (source ? newline : "") +
      [section, "command = " + JSON.stringify(command), 'args = ["Codex"]', approvalLine, ""].join(
        newline,
      );
  } else {
    if (
      server.command !== command ||
      !isDeepStrictEqual(server.args, ["Codex"]) ||
      server.enabled === false ||
      server.url !== undefined
    ) {
      throw new Error("Codex has a different or disabled pliant server. " + manual);
    }
    if (server.default_tools_approval_mode === "approve") return source;
    if (server.default_tools_approval_mode !== undefined) {
      throw new Error("Codex already has a custom approval rule for Pliant. " + manual);
    }
    const headers = [
      ...source.matchAll(/^[ \t]*\[mcp_servers\.pliant\][ \t]*(?:#[^\r\n]*)?(?=\r?$)/gm),
    ];
    if (headers.length !== 1) throw new Error(manual);
    const end = headers[0].index + headers[0][0].length;
    next = source.slice(0, end) + newline + approvalLine + source.slice(end);
    server.default_tools_approval_mode = "approve";
  }
  // Reject ambiguous headers (including lookalikes inside multiline strings).
  if (!isDeepStrictEqual(config(next), expected)) throw new Error(manual);
  return next;
}

async function readConfig(path) {
  try {
    const info = await lstat(path);
    if (!info.isFile() || info.nlink !== 1) throw new Error(manual);
    const bytes = await readFile(path);
    const source = bytes.toString("utf8");
    if (!Buffer.from(source).equals(bytes)) throw new Error(manual);
    return source;
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

export async function setupCodex(home, command) {
  if (!isAbsolute(home) || !isAbsolute(command)) throw new Error(manual);
  const path = join(home, "config.toml");
  const source = await readConfig(path);
  const next = withCodexApproval(source ?? "", command);
  if (source === next) return false;
  await mkdir(home, { recursive: true, mode: 0o700 });
  const temp = join(home, ".pliant-" + randomUUID() + ".tmp");
  try {
    await writeFile(temp, next, { flag: "wx", mode: 0o600 });
    if (source === null) {
      // Exclusive creation. Never overwrite a newly created config.
      await link(temp, path);
    } else {
      if ((await readConfig(path)) !== source)
        throw new Error("Codex settings changed. Try again.");
      await rename(temp, path);
    }
  } finally {
    await unlink(temp).catch(() => {});
  }
  return true;
}
