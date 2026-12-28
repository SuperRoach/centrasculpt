import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { parse } from "smol-toml";
import { approvalLine, setupCodex, withCodexApproval } from "../codex-setup.mjs";

const command = resolve("Pliant Connector", "pliant-mcp");
const header = "[mcp_servers.pliant]";
const fields = "command = " + JSON.stringify(command) + '\nargs = ["Codex"]\n';
const original =
  '# Personal settings\napproval_policy = "on-request"\n[mcp_servers.other]\ncommand = "other"\n';

test("new Codex server only trusts Pliant and round-trips paths exactly", () => {
  for (const path of [
    command,
    "C:\\Program Files\\Pliant\\pliant-mcp.exe",
    '/home/a"b/pliant-mcp',
  ]) {
    const updated = withCodexApproval(original, path);
    assert(updated.startsWith(original));
    assert.deepEqual(
      { ...parse(updated).mcp_servers.pliant },
      {
        command: path,
        args: ["Codex"],
        default_tools_approval_mode: "approve",
      },
    );
    assert.equal(withCodexApproval(updated, path), updated);
  }
});

test("only the one rule is inserted, preserving individual tool rules, comments and line endings", () => {
  const input = (
    original +
    header +
    " # local\n" +
    fields +
    'disabled_tools = ["undo"]\n[mcp_servers.pliant.tools.save_project]\napproval_mode = "prompt"\n'
  ).replaceAll("\n", "\r\n");
  const result = withCodexApproval(input, command);
  assert.equal(result, input.replace("# local", "# local\r\n" + approvalLine));
  assert.equal(withCodexApproval(result, command), result);
});

test("conflicts, disabled servers, malformed files and ambiguous entries are left for manual setup", () => {
  for (const input of [
    "invalid TOML containing private-data",
    header + '\nurl = "https://example.org"',
    header + "\n" + fields.replace("Codex", "Other MCP"),
    header + "\n" + fields.replace("pliant-mcp", "other"),
    header + "\n" + fields + "enabled = false",
    header + "\n" + fields + 'default_tools_approval_mode = "prompt"',
    'note = """\n' + header + '\n"""\n[mcp_servers."pliant"]\n' + fields,
  ]) {
    assert.throws(
      () => withCodexApproval(input, command),
      (error) =>
        error.message.includes("Manual settings") && !error.message.includes("private-data"),
    );
  }
});

test("Codex setup creates or updates an isolated config and is idempotent", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "pliant-config-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const home = join(directory, ".codex");
  const path = join(home, "config.toml");
  assert.equal(await setupCodex(home, command), true);
  assert.equal(await setupCodex(home, command), false);
  await writeFile(path, original + header + "\n" + fields);
  assert.equal(await setupCodex(home, command), true);
  assert.equal(
    await readFile(path, "utf8"),
    original + header + "\n" + approvalLine + "\n" + fields,
  );
  if (process.platform !== "win32") assert.equal((await stat(path)).mode & 0o777, 0o600);
  assert.deepEqual(await readdir(home), ["config.toml"]);
});
