// Optional, unsigned previews from Apple silicon. See README for the matching Node distributions.
import { execFileSync } from "node:child_process";
import { chmod, cp, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { makeInstaller } from "./package.mjs";
import { helperName } from "./setup.mjs";

const platform = process.argv[2];
if (process.platform !== "darwin" || !["win32", "linux"].includes(platform)) {
  throw new Error("Run node cross-preview.mjs win32 or node cross-preview.mjs linux on macOS.");
}
const staged = join(import.meta.dirname, "../work/connector");
const cross = join(staged, "cross");
const preview = join(cross, platform);
const resources = join(preview, "resources");
const output = join(resources, helperName(platform));
const executable = join(
  cross,
  "node-" + process.version + (platform === "win32" ? "-win-x64/node.exe" : "-linux-x64/bin/node"),
);
const config = join(preview, "sea.json");
for (const dir of ["app", "resources"]) {
  await rm(join(preview, dir), { recursive: true, force: true });
}
await mkdir(resources, { recursive: true });
await cp(join(staged, "app"), join(preview, "app"), { recursive: true });
for (const name of ["editor", "THIRD_PARTY_NOTICES.txt"]) {
  await cp(join(staged, "resources", name), join(resources, name), { recursive: true });
}
await writeFile(
  config,
  JSON.stringify({
    main: join(staged, "helper.mjs"),
    mainFormat: "module",
    output,
    executable,
    disableExperimentalSEAWarning: true,
    useSnapshot: false,
    useCodeCache: false,
    execArgvExtension: "none",
  }),
);
execFileSync(process.execPath, ["--build-sea=" + config], { stdio: "inherit" });
await chmod(output, 0o755);
await makeInstaller(platform, preview);
