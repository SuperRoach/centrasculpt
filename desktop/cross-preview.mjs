// Optional, unsigned previews from Apple silicon.
import { cp, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { buildHelper } from "./build-helper.mjs";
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
for (const dir of ["app", "resources"]) {
  await rm(join(preview, dir), { recursive: true, force: true });
}
await mkdir(resources, { recursive: true });
await cp(join(staged, "app"), join(preview, "app"), { recursive: true });
for (const name of ["editor", "THIRD_PARTY_NOTICES.txt"]) {
  await cp(join(staged, "resources", name), join(resources, name), { recursive: true });
}
await buildHelper(platform, output);
await makeInstaller(platform, preview);
