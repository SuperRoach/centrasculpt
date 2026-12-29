// Produce two small module graphs from source. The packaged app needs no node_modules.
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { build } from "esbuild";
import pkg from "../package.json" with { type: "json" };
import { schemaFingerprint } from "../scripts/agent-schemas.mjs";
import { buildHelper, helperNotices } from "./build-helper.mjs";
import { packEditor } from "./pack-editor.mjs";
import { helperName } from "./setup.mjs";

const root = join(import.meta.dirname, "..");
const staged = join(root, "work/connector");
const app = join(staged, "app");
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

async function bundle(entry, outfile) {
  const { metafile } = await build({
    absWorkingDir: import.meta.dirname,
    entryPoints: [entry],
    outfile,
    platform: "node",
    target: "node24",
    format: "esm",
    external: ["electron"],
    bundle: true,
    metafile: true,
    plugins: [
      {
        name: "exclude-development-discovery",
        setup(builder) {
          builder.onLoad({ filter: /[\\/]agent-discovery\.mjs$/ }, () => ({
            contents:
              'throw new Error("Development discovery is unavailable in Pliant Connector."); export const checkout = undefined;',
          }));
        },
      },
    ],
    banner: {
      js: 'import {createRequire as makeRequire} from "node:module"; const require = makeRequire(import.meta.url);',
    },
  });
  return Object.keys(metafile.inputs);
}

async function buildUI() {
  const ui = join(app, "ui");
  await mkdir(ui, { recursive: true });
  await copyFile(join(import.meta.dirname, "ui/index.html"), join(ui, "index.html"));
  await copyFile(join(import.meta.dirname, "preload.cjs"), join(app, "preload.cjs"));
  const { metafile } = await build({
    absWorkingDir: import.meta.dirname,
    entryPoints: ["ui/index.js"],
    outdir: ui,
    platform: "browser",
    format: "esm",
    target: "chrome130",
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
  const nodeDir = dirname(process.execPath);
  const nodeLicense = await readFile(
    join(nodeDir, process.platform === "win32" ? "." : "..", "LICENSE"),
    "utf8",
  );
  const texts = ["Node.js " + process.version + "\n" + nodeLicense, await helperNotices()];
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

await mkdir(resources, { recursive: true });
if (process.argv.includes("--helper")) {
  await buildHelper(process.platform, binary);
} else {
  await verifyEditor();
  for (const dir of [app, resources]) {
    await rm(dir, { recursive: true, force: true });
    await mkdir(dir);
  }
  const inputs = await Promise.all([
    bundle("main.mjs", join(app, "main.mjs")),
    buildUI(),
    buildHelper(process.platform, binary),
    packEditor(dist, join(resources, "editor")),
    ...(process.platform === "darwin" ? ["LICENSE", "LICENSES.chromium.html"] : []).map((name) =>
      copyFile(
        join(import.meta.dirname, "node_modules/electron/dist", name),
        join(resources, "Electron-" + name),
      ),
    ),
  ]);
  await notices(inputs.slice(0, 2).flat());
  await writeFile(
    join(app, "package.json"),
    JSON.stringify(
      {
        name: "pliant-connector",
        desktopName: "pliant-connector.desktop",
        productName: "Pliant Connector",
        main: "main.mjs",
        version: pkg.version,
        type: "module",
        author: "Pliant",
        homepage: "https://pliantsculpt.com/",
        description: "Connect a local MCP assistant to Pliant in your browser.",
      },
      null,
      2,
    ),
  );
}
