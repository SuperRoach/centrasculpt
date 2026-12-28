// The fixed-purpose stdio executable. Arguments never select a script or server.
import { runAdapter } from "./adapter.mjs";
import { labels } from "./setup.mjs";

const [label, ...extra] = process.argv.slice(2);
if (!labels.includes(label) || extra.length) {
  console.error("Use the command and single argument shown in Pliant Connector.");
  process.exitCode = 2;
} else {
  await runAdapter(label);
}
