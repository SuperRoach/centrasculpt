import { readdir, readFile, writeFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";

// An ICO entry can contain the original PNG unchanged. Both windres and
// NSIS consume this same file. No image converter is required at build time.
async function icon() {
  const png = await readFile(join(import.meta.dirname, "../public/icons/pliant-192.png"));
  if (png.readUInt32BE(16) !== 192 || png.readUInt32BE(20) !== 192) {
    throw new Error("Expected the 192 px Pliant icon.");
  }
  const header = Buffer.alloc(22);
  header.writeUInt16LE(1, 2); // icon
  header.writeUInt16LE(1, 4); // one image
  header[6] = header[7] = 192;
  header.writeUInt16LE(1, 10); // planes
  header.writeUInt16LE(32, 12);
  header.writeUInt32LE(png.length, 14);
  header.writeUInt32LE(header.length, 18);
  return Buffer.concat([header, png]);
}

// Embed explicit removal instructions in the uninstaller. Never recursively
// erase an installation directory or trust an editable runtime file list.
async function uninstallFiles(resources) {
  const dirs = [];
  const files = [];
  for (const entry of await readdir(resources, { recursive: true, withFileTypes: true })) {
    const name = relative(resources, join(entry.parentPath, entry.name)).split(sep).join("\\");
    if (name === "pliant-mcp.exe") continue; // installed beside the app
    if ((!entry.isDirectory() && !entry.isFile()) || /["$*?:\r\n]/.test(name)) {
      throw new Error("Unexpected Windows resource path " + name);
    }
    (entry.isDirectory() ? dirs : files).push(name);
  }
  return [
    ...files.sort().map((name) => 'Delete "$INSTDIR\\resources\\' + name + '"'),
    ...dirs
      .sort()
      .reverse()
      .map((name) => 'RMDir "$INSTDIR\\resources\\' + name + '"'),
    'RMDir "$INSTDIR\\resources"',
  ];
}

export async function windowsResources(staged, version) {
  const match = /^(\d+\.\d+\.\d+)(?:-[a-zA-Z0-9.-]+)?$/.exec(version);
  if (!match) throw new Error("Invalid Windows version.");
  const numeric = match[1] + ".0";
  const header = [
    "#define PLIANT_NUMERIC_VERSION " + numeric.replaceAll(".", ","),
    "#define PLIANT_VERSION " + JSON.stringify(version),
    "",
  ];
  const uninstall = [
    '!define NUMERIC_VERSION "' + numeric + '"',
    // Electron preview locale files. Leave any unrelated files intact.
    "!macro RemoveLegacyLocales",
    ...(
      "af am ar bg bn ca cs da de el en-GB en-US es-419 es et fa fi fil fr gu he hi hr hu id it ja " +
      "kn ko lt lv ml mr ms nb nl pl pt-BR pt-PT ro ru sk sl sr sv sw ta te th tr uk ur vi zh-CN zh-TW"
    )
      .split(" ")
      .map((name) => 'Delete "$INSTDIR\\locales\\' + name + '.pak"'),
    'RMDir "$INSTDIR\\locales"',
    "!macroend",
    "!macro RemoveResources",
    ...(await uninstallFiles(join(staged, "resources"))),
    "!macroend",
    "",
  ];
  await Promise.all([
    writeFile(join(staged, "pliant.ico"), await icon()),
    writeFile(join(staged, "pliant-version.h"), header.join("\n")),
    writeFile(join(staged, "pliant-uninstall.nsh"), "\uFEFF" + uninstall.join("\n")),
  ]);
}
