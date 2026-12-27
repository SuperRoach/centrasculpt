import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("compile cache invalidates changed source, missing output and corrupt output", () => {
  const root = mkdtempSync(join(tmpdir(), "vr-compile-"));
  try {
    // A minimal source tree exercises both import forms without copying and
    // recompiling the editor or depending on any particular feature module.
    mkdirSync(join(root, "src/assets"), { recursive: true });
    writeFileSync(join(root, "src/assets/helvetiker_regular.typeface.json"), "{}");
    writeFileSync(
      join(root, "src/entry.ts"),
      'import { value } from "./helper"; export const result = value;',
    );
    writeFileSync(join(root, "src/helper.ts"), "export const value: number = 1;");
    writeFileSync(join(root, "src/lazy.ts"), 'export const load = () => import("./helper");');
    writeFileSync(join(root, "src/empty.d.ts"), "declare const metadata: string;");

    const module = new URL("../scripts/compile-core.mjs", import.meta.url).href;
    const run = () => {
      const p = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `const {compileStats}=await import(${JSON.stringify(module)});console.log(JSON.stringify(compileStats));`,
        ],
        { cwd: root, encoding: "utf8" },
      );
      assert.equal(p.status, 0, p.stderr);
      return JSON.parse(p.stdout);
    };
    const cold = run();
    assert.equal(cold.compiled, 3);
    assert.equal(cold.cached, 0);
    assert.match(
      readFileSync(join(root, "work/test-build/entry.mjs"), "utf8"),
      /from ["']\.\/helper\.mjs["']/,
    );
    assert.match(
      readFileSync(join(root, "work/test-build/lazy.mjs"), "utf8"),
      /import\(["']\.\/helper\.mjs["']\)/,
    );
    assert.deepEqual(run(), { compiled: 0, cached: cold.compiled });
    writeFileSync(join(root, "src/new-module.ts"), "export const added = true;");
    assert.deepEqual(run(), { compiled: 1, cached: 3 });
    const output = join(root, "work/test-build/helper.mjs"),
      original = readFileSync(output, "utf8");
    writeFileSync(output, "corrupt");
    assert.equal(run().compiled, 1);
    assert.equal(readFileSync(output, "utf8"), original);
    rmSync(output);
    assert.equal(run().compiled, 1);
    const source = join(root, "src/helper.ts");
    writeFileSync(source, readFileSync(source, "utf8") + "\n// cache invalidation probe\n");
    assert.equal(run().compiled, 1);
    assert.match(readFileSync(output, "utf8"), /cache invalidation probe/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
