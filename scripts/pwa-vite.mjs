import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

/** Use the output of this specific build, including lazy chunks, module workers
 * and the guide. Do not include arbitrary files in the deployment directory. */
export function pwaPlugin() {
  return {
    name: "centra-offline-editor",
    apply: "build",
    writeBundle: {
      order: "post",
      sequential: true,
      async handler(options, bundle) {
        const dist = options.dir;
        const files = new Set(["index.html", "about.html", "manifest.webmanifest", "favicon.svg"]);
        for (const path of Object.keys(bundle))
          if (path.startsWith("assets/") && !path.endsWith(".map")) files.add(path);
        for (const dir of ["icons", "clay-audio", "read-the-docs"]) {
          const root = resolve(dist, dir);
          for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
            if (entry.isFile()) {
              const path = resolve(entry.parentPath, entry.name)
                .slice(root.length + 1)
                .replaceAll("\\", "/");
              files.add(dir + "/" + path);
            }
          }
        }
        const paths = [...files].sort();
        const worker = await readFile(new URL("./offline-worker.js", import.meta.url), "utf8");
        const hash = createHash("sha256").update(worker);
        for (const path of paths) hash.update(path).update(await readFile(resolve(dist, path)));
        const version = hash.digest("hex").slice(0, 20);
        await writeFile(
          resolve(dist, "sw.js"),
          `const version=${JSON.stringify(version)}, files=${JSON.stringify(paths)};\n${worker}`,
        );
      },
    },
  };
}
