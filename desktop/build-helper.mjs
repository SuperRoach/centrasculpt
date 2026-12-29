import { execFileSync } from "node:child_process";
import { chmod, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { z } from "zod";
import { schemaFingerprint } from "../scripts/agent-schemas.mjs";
import { adapterProfile, annotations } from "./adapter.mjs";
import { labels } from "./setup.mjs";

const cwd = join(import.meta.dirname, "native");

function manifest() {
  const codex = adapterProfile("Codex");
  const profile = ({ instructions, metadata }) => ({ instructions, metadata });
  return {
    labels,
    fingerprint: schemaFingerprint,
    server: codex.server,
    default: profile(adapterProfile("Other MCP")),
    codex: profile(codex),
    tools: Object.entries(codex.catalog).map(([name, tool]) => ({
      name,
      description: tool.description,
      inputSchema: z.toJSONSchema(tool.schema, { target: "draft-7", io: "input" }),
      annotations: annotations(name),
    })),
  };
}

// Compile one fixed-purpose helper, including offline discovery, for each target.
// Never inherit a user's Go workspace, local module replacements or build flags.
export async function buildHelper(platform, output) {
  const env = {
    ...process.env,
    GOWORK: "off",
    GOFLAGS: "",
    GOOS: platform === "win32" ? "windows" : platform,
    GOARCH: platform === "darwin" ? "arm64" : "amd64",
    CGO_ENABLED: "0",
  };
  const go = (args, stdio = "inherit") =>
    execFileSync("go", args, { cwd, env, stdio, encoding: "utf8" });
  await writeFile(join(cwd, "catalog.json"), JSON.stringify(manifest()));
  go([
    "build",
    "-mod=readonly",
    "-trimpath",
    "-buildvcs=false",
    "-ldflags=-s -w",
    "-o",
    resolve(output),
    ".",
  ]);
  await chmod(output, 0o755);
  if (platform === "darwin") {
    execFileSync("codesign", ["--force", "--sign", "-", output], { stdio: "inherit" });
  }
}

// Collect the toolchain and module licenses, including Windows-only modules
// when staging cross-platform previews on macOS.
export async function helperNotices() {
  const query = (...args) =>
    execFileSync("go", args, {
      cwd,
      env: { ...process.env, GOFLAGS: "", GOWORK: "off" },
      encoding: "utf8",
    }).trim();
  const root = query("env", "GOROOT");
  const lines = [
    query("version"),
    await readFile(join(root, "LICENSE"), "utf8"),
    await readFile(join(root, "PATENTS"), "utf8"),
  ];
  const modules = query("mod", "download", "-json").split(/\n(?=\{)/);
  for (const raw of modules) {
    const info = JSON.parse(raw);
    lines.push(info.Path + " " + info.Version, await readFile(join(info.Dir, "LICENSE"), "utf8"));
    try {
      lines.push(await readFile(join(info.Dir, "PATENTS"), "utf8"));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  return lines.join("\n\n");
}
