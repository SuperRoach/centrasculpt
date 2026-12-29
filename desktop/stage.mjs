// Generate a self-contained setup window, fixed-purpose MCP helper and offline editor.
import { execFileSync } from "node:child_process";
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { build } from "esbuild";
import { schemaFingerprint } from "../scripts/agent-schemas.mjs";
import { buildHelper, helperNotices } from "./build-helper.mjs";
import { buildValidator } from "./build-validator.mjs";
import { packEditor } from "./pack-editor.mjs";
import pkg from "./package.json" with { type: "json" };
import { helperName } from "./setup.mjs";

const root = join(import.meta.dirname, "..");
const staged = join(root, "work/connector");
const app = join(import.meta.dirname, "app");
const resources = join(staged, "resources");
const dist = join(root, "dist");
const binary = join(resources, helperName(process.platform));

async function verifyEditor() {
  const files = await readdir(join(dist, "assets"));
  for (const file of files.filter((name) => name.endsWith(".js"))) {
    const source = await readFile(join(dist, "assets", file), "utf8");
    if (source.includes(schemaFingerprint) && source.includes("127.0.0.1:43126/mcp")) return;
  }
  throw new Error(
    "The built editor is missing the current connector. Run npm run build in the repository root first.",
  );
}

async function buildUI() {
  const ui = join(app, "ui");
  await rm(ui, { recursive: true, force: true });
  await mkdir(ui, { recursive: true });
  await copyFile(join(import.meta.dirname, "ui/index.html"), join(ui, "index.html"));
  await copyFile(join(root, "public/icons/pliant-512.png"), join(ui, "pliant-512.png"));
  const { metafile } = await build({
    absWorkingDir: import.meta.dirname,
    entryPoints: ["ui/index.js"],
    outdir: ui,
    platform: "browser",
    format: "esm",
    target: ["safari16", "chrome109", "firefox115"],
    bundle: true,
    loader: { ".woff2": "file" },
    assetNames: "[name]",
    metafile: true,
  });
  return Object.keys(metafile.inputs);
}

async function notices(inputs) {
  const modules = new Set();
  for (const input of inputs) {
    const match = input.match(/^(.+?node_modules\/(?:@[^/]+\/)?[^/]+)\//);
    if (match) modules.add(resolve(import.meta.dirname, match[1]));
  }
  modules.add(join(root, "node_modules/zod"));
  const texts = [await helperNotices()];
  for (const dir of [...modules].sort()) {
    const file = (await readdir(dir)).find((name) => /^licen[cs]e(\.md|\.txt)?$/i.test(name));
    const info = JSON.parse(await readFile(join(dir, "package.json")));
    texts.push(
      info.name +
        " " +
        info.version +
        "\n" +
        (file ? await readFile(join(dir, file), "utf8") : info.license),
    );
  }
  await writeFile(join(resources, "THIRD_PARTY_NOTICES.txt"), texts.join("\n\n"));
}

// The setup UI is embedded into the executable. The large editor is served
// directly from resources, so the application does not have to unpack on launch.
const shellName = process.platform === "win32" ? "Pliant Connector.exe" : "pliant-connector";
const shell = join(staged, shellName);
const nativeBuild = () => {
  const windows = process.platform === "win32";
  const linux = process.platform === "linux";
  const tags = linux ? "desktop,production,webkit2_41" : "desktop,production";
  const flags = [
    "-s",
    "-w",
    "-X",
    "main.version=" + pkg.version,
    "-X",
    "main.fingerprint=" + schemaFingerprint,
  ];
  if (windows) flags.push("-H=windowsgui");
  if (windows) {
    execFileSync(
      "windres",
      [
        "-I",
        "..",
        "-I",
        "../../work/connector",
        "-i",
        "../windows.rc",
        "-o",
        "app_windows_amd64.syso",
        "-O",
        "coff",
      ],
      { cwd: app, stdio: "inherit" },
    );
  }
  execFileSync(
    "go",
    [
      "build",
      "-mod=readonly",
      "-buildvcs=false",
      "-trimpath",
      "-tags",
      tags,
      "-ldflags=" + flags.join(" "),
      "-o",
      shell,
      ".",
    ],
    {
      cwd: app,
      stdio: "inherit",
      env: {
        ...process.env,
        GOWORK: "off",
        GOFLAGS: "",
        GOOS: windows ? "windows" : process.platform,
        GOARCH: process.platform === "darwin" ? "arm64" : "amd64",
        CGO_ENABLED: windows ? "0" : "1",
        ...(process.platform === "darwin"
          ? {
              MACOSX_DEPLOYMENT_TARGET: "14.0",
              CGO_CFLAGS: "-mmacosx-version-min=14.0 -O2 -g",
              CGO_LDFLAGS: "-mmacosx-version-min=14.0",
            }
          : {}),
      },
    },
  );
};

await mkdir(resources, { recursive: true });
if (process.argv.includes("--helper")) {
  await buildHelper(process.platform, binary);
} else {
  await verifyEditor();
  await rm(resources, { recursive: true, force: true });
  await mkdir(resources);
  const [inputs] = await Promise.all([
    buildUI(),
    buildValidator(),
    buildHelper(process.platform, binary),
    packEditor(dist, join(resources, "editor")),
  ]);
  await notices(inputs);
  if (process.platform === "win32") {
    const { windowsResources } = await import("./windows-icon.mjs");
    await windowsResources(staged, pkg.version);
    if (process.argv.includes("--start")) await copyFile(binary, join(staged, "pliant-mcp.exe"));
  }
  nativeBuild();
  if (process.argv.includes("--start")) {
    if (process.platform === "darwin") {
      const { macBundle } = await import("./package.mjs");
      execFileSync(join(await macBundle(staged), "Contents/MacOS/Pliant Connector"), [], {
        stdio: "inherit",
      });
    } else execFileSync(shell, [], { stdio: "inherit" });
  }
}
