import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import ts from "typescript";

const digest = (s) => createHash("sha256").update(s).digest("hex");
const cacheFile = "work/test-build/.compile-cache.json";
mkdirSync("work/test-build", { recursive: true });
mkdirSync("work/test-build/assets", { recursive: true });
copyFileSync(
  "src/assets/helvetiker_regular.typeface.json",
  "work/test-build/assets/helvetiker_regular.typeface.json",
);
let cache = {};
try {
  cache = JSON.parse(readFileSync(cacheFile, "utf8"));
} catch {}
if (!cache || typeof cache !== "object") cache = {};
export const compileStats = { compiled: 0, cached: 0 };
const nextCache = Object.create(null);
const options = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext };

// The editor uses flat TypeScript modules. Discover new modules automatically
// so moving a helper cannot leave tests importing a missing build artifact.
for (const file of readdirSync("src").sort()) {
  if (!file.endsWith(".ts") || file.endsWith(".d.ts")) continue;
  const name = file.slice(0, -3);
  const source = readFileSync(`src/${name}.ts`, "utf8")
    .replace(
      /from (["'])(\.\/[^"']+)\1/g,
      (_match, quote, specifier) =>
        `from ${quote}${specifier.endsWith(".json") ? specifier : `${specifier}.mjs`}${quote}`,
    )
    .replace(
      /import\((["'])(\.\/[^"']+)\1\)/g,
      (_match, quote, specifier) =>
        `import(${quote}${specifier.endsWith(".json") ? specifier : `${specifier}.mjs`}${quote})`,
    );
  const output = `work/test-build/${name}.mjs`,
    key = digest(JSON.stringify([ts.version, options, source]));
  const prior = cache[name];
  if (
    prior?.key === key &&
    existsSync(output) &&
    digest(readFileSync(output)) === prior.outputHash
  ) {
    nextCache[name] = prior;
    compileStats.cached++;
    continue;
  }
  const text = ts.transpileModule(source, { compilerOptions: options }).outputText;
  const temporary = `${output}.${process.pid}.tmp`;
  writeFileSync(temporary, text);
  renameSync(temporary, output);
  nextCache[name] = { key, outputHash: digest(text) };
  compileStats.compiled++;
}
const temporaryCache = `${cacheFile}.${process.pid}.tmp`;
writeFileSync(temporaryCache, JSON.stringify(nextCache));
renameSync(temporaryCache, cacheFile);
