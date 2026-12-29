import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { build } from "esbuild";

// Keep the same Zod parsers, defaults and permission classifications as the
// developer bridge. Only the catalogue digest is generated at build time.
// Refuse to bundle a changed module boundary instead of stubbing Node crypto.
export async function buildValidator() {
  const schema = await readFile(new URL("../scripts/agent-schemas.mjs", import.meta.url), "utf8");
  const first = schema.indexOf("export function toolCatalogFingerprint(");
  const last = schema.indexOf("export const requestSchema");
  if (first < 0 || last < first) throw new Error("Check the Pliant schema module boundaries.");
  const parsers = (schema.slice(0, first) + schema.slice(last)).replace(
    'import { createHash } from "node:crypto";',
    "",
  );
  await build({
    stdin: {
      resolveDir: join(import.meta.dirname, "..", "scripts"),
      contents: `${parsers}
        export function validate(name, rawArgs) {
          try {
            const { args } = validateCall({ name, args: JSON.parse(rawArgs) });
            const { waitForApply, ...stableArgs } = args;
            return JSON.stringify({
              args, write: isWrite(name), image: hasImage(name),
              fingerprintInput: JSON.stringify({ name, args: stableArgs })
            });
          } catch (error) {
            const issues = error.issues?.slice(0, 3).map(({ path, message }) =>
              path.length ? path.join(".") + ": " + message : message
            );
            return JSON.stringify({ error: issues?.join(". ").slice(0, 4096) || "Invalid tool arguments." });
          }
        }`,
    },
    outfile: join(import.meta.dirname, "app", "host", "validator.js"),
    bundle: true,
    minify: true,
    target: "es2019",
    format: "iife",
    globalName: "pliantSchema",
  });
}

if (import.meta.main) await buildValidator();
