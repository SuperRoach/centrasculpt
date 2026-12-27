import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { affectedTests } from "../scripts/test-selection.mjs";

function fixture(t, files) {
  const previous = process.cwd();
  const root = mkdtempSync(join(tmpdir(), "vr-tests-"));
  t.after(() => {
    process.chdir(previous);
    rmSync(root, { recursive: true, force: true });
  });
  process.chdir(root);
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  const tests = Object.keys(files).filter((file) => file.endsWith(".test.mjs"));
  return (changed) => affectedTests(tests, changed);
}

test("affected tests include transitive, dynamic and helper imports, including cycles", (t) => {
  const select = fixture(t, {
    "tests/a.test.mjs": "import '../work/test-build/a.mjs';",
    "tests/b.test.mjs": "import './helper.mjs';",
    "tests/c.test.mjs": "import '../work/test-build/c.mjs';",
    "tests/helper.mjs": "await import('../work/test-build/b.mjs');",
    "src/a.ts": "import './b';",
    "src/b.ts": "import './a';",
    "src/c.ts": "",
  });
  const tests = ["tests/a.test.mjs", "tests/b.test.mjs", "tests/c.test.mjs"];
  assert.deepEqual(select(["src/b.ts"]), tests.slice(0, 2));
  assert.deepEqual(select(["tests/helper.mjs"]), [tests[1]]);
  assert.deepEqual(select(["tests/c.test.mjs"]), [tests[2]]);
  assert.deepEqual(select(["docs/status.md"]), []);
  assert.deepEqual(select([]), []);
  assert.deepEqual(select(["src/main.ts"]), tests);
  assert.deepEqual(select(["package.json"]), tests);
  assert.deepEqual(select(["scripts/test.mjs"]), tests);
  assert.deepEqual(select(["WHATS_NEW.md"]), tests);
});

test("runtime Markdown, guide inputs and literal reads select their consumers", (t) => {
  const select = fixture(t, {
    "tests/release.test.mjs": "readFileSync('WHATS_NEW.md', 'utf8');",
    "tests/guide.test.mjs": "import '../scripts/guide.mjs';",
    "scripts/guide.mjs": "await readFile('docs/brand.html.in', 'utf8');",
    "tests/view.test.mjs": "import '../work/test-build/view.mjs';",
    "src/view.ts": "import copy from '../docs/copy.md?raw';",
    "tests/other.test.mjs": "// readFileSync('WHATS_NEW.md')",
  });
  assert.deepEqual(select(["WHATS_NEW.md"]), ["tests/release.test.mjs"]);
  assert.deepEqual(select(["docs/brand.html.in"]), ["tests/guide.test.mjs"]);
  assert.deepEqual(select(["docs/copy.md", "WHATS_NEW.md", "README.md"]), [
    "tests/release.test.mjs",
    "tests/view.test.mjs",
  ]);
});

test("source readers join importers without narrowing the fallback for untested entry points", (t) => {
  const select = fixture(t, {
    "tests/import.test.mjs": "import '../work/test-build/view.mjs';",
    "src/view.ts": "",
    "tests/text.test.mjs": "readFileSync('src/view.ts'); readFileSync('src/main.ts');",
    "tests/url.test.mjs": "await readFile(new URL('../src/view.ts', import.meta.url));",
    "tests/other.test.mjs": "",
    "src/main.ts": "",
  });
  assert.deepEqual(select(["src/view.ts"]), [
    "tests/import.test.mjs",
    "tests/text.test.mjs",
    "tests/url.test.mjs",
  ]);
  assert.equal(select(["src/main.ts"]).length, 4);
});
