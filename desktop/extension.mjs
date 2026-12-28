import { strToU8, zipSync } from "fflate";
import { helperName } from "./setup.mjs";

// Bundle the same signed helper Claude will launch, with no saved registration or tokens.
export function claudeExtension(binary, version, platform) {
  const entry = "server/" + helperName(platform);
  const manifest = {
    manifest_version: "0.3",
    name: "pliant-connector",
    display_name: "Pliant Connector",
    description: "Work with the Pliant project you approve on this computer.",
    version,
    author: { name: "Pliant" },
    homepage: "https://pliantsculpt.com/connect/",
    server: {
      type: "binary",
      entry_point: entry,
      mcp_config: { command: "${__dirname}/" + entry, args: ["Claude Desktop"] },
    },
    compatibility: { platforms: [platform] },
  };
  return zipSync({
    "manifest.json": strToU8(JSON.stringify(manifest, null, 2)),
    [entry]: [binary, { level: 0, os: 3, attrs: 0o100755 << 16 }],
  });
}
