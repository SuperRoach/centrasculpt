import { existsSync, readFileSync } from "node:fs";
import { posix } from "node:path";
import ts from "typescript";

function modulePath(file, specifier) {
  const path = posix.join(posix.dirname(file), specifier.split("?")[0]);
  if (path.startsWith("work/test-build/"))
    return path.replace(/^work\/test-build\//, "src/").replace(/\.mjs$/, ".ts");
  return !posix.extname(path) && existsSync(`${path}.ts`) ? `${path}.ts` : path;
}

// Literal reads are extra dependencies, not imports. Reading an entry point's
// text cannot establish that any of its code has been exercised.
function fileReads(file, source) {
  const paths = [];
  if (!source.includes("readFile")) return paths;
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest);
  function visit(node) {
    if (
      ts.isCallExpression(node) &&
      /^(?:.*\.)?readFile(?:Sync)?$/.test(node.expression.getText(tree))
    ) {
      const [arg] = node.arguments;
      if (arg && ts.isStringLiteralLike(arg)) paths.push(posix.normalize(arg.text));
      else if (arg && ts.isNewExpression(arg) && arg.expression.getText(tree) === "URL") {
        const path = arg.arguments?.[0];
        if (path && ts.isStringLiteralLike(path)) paths.push(modulePath(file, path.text));
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  return paths;
}

export function affectedTests(files, changed) {
  const inputs = changed.filter((path) => !path.startsWith("outputs/"));
  if (!inputs.length) return [];
  const isCode = (path) => path.startsWith("src/") || path.startsWith("tests/");
  if (inputs.some((path) => !isCode(path) && !path.startsWith("docs/") && !path.endsWith(".md")))
    return files;

  // Walk each module once, then trace changes back to the tests. Both sets
  // double as worklists, so cycles and shared helpers need no special cases.
  const modules = new Set(files);
  const consumers = new Map();
  function link(input, file) {
    if (!consumers.has(input)) consumers.set(input, new Set());
    consumers.get(input).add(file);
  }
  for (const file of modules) {
    if (!/\.[cm]?[jt]s$/.test(file) || !existsSync(file)) continue;
    const source = readFileSync(file, "utf8");
    for (const { fileName } of ts.preProcessFile(source, true, true).importedFiles) {
      if (!fileName.startsWith(".")) continue;
      const path = modulePath(file, fileName);
      modules.add(path);
      link(path, file);
    }
    for (const path of fileReads(file, source)) link(path, file);
  }

  // Keep unknown source changes conservative. The release history ships
  // inside the app, so it also needs a fallback if its direct test goes away.
  if (inputs.some((path) => isCode(path) && !modules.has(path))) return files;
  if (inputs.includes("WHATS_NEW.md") && !consumers.has("WHATS_NEW.md")) return files;
  const affected = new Set(inputs);
  for (const path of affected) {
    for (const consumer of consumers.get(path) ?? []) affected.add(consumer);
  }
  return files.filter((file) => affected.has(file));
}
