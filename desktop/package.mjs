// Each installer is assembled on its target OS. Publishing is a separate step.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { copyFile, cp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import pkg from "./package.json" with { type: "json" };

const title = "Pliant Connector";
const version = pkg.version;
const icon = join(import.meta.dirname, "../public/icons/pliant-512.png");
const signing = process.env.PLIANT_SIGN === "true";
function run(command, ...args) {
  execFileSync(command, args, { stdio: "inherit" });
}
async function fresh(dir) {
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
}
function macSign(path) {
  const identity = signing ? process.env.MAC_SIGN_IDENTITY : "-";
  if (!identity || (signing && identity === "-"))
    throw new Error("Missing Developer ID Application identity.");
  run(
    "codesign",
    "--force",
    "--sign",
    identity,
    ...(signing ? ["--options", "runtime", "--timestamp"] : []),
    path,
  );
}
export async function macBundle(staged) {
  const folder = join(staged, "installers/mac-arm64");
  const app = join(folder, title + ".app");
  const contents = join(app, "Contents");
  const resources = join(contents, "Resources");
  const iconset = join(staged, "Pliant.iconset");
  await fresh(folder);
  await fresh(iconset);
  await mkdir(join(contents, "MacOS"), { recursive: true });
  await copyFile(join(staged, "pliant-connector"), join(contents, "MacOS", title));
  await cp(join(staged, "resources"), resources, { recursive: true });
  for (const size of [16, 32, 128, 256, 512]) {
    for (const scale of [1, 2]) {
      const width = String(size * scale);
      const path = join(iconset, "icon_" + size + "x" + size + (scale === 2 ? "@2x" : "") + ".png");
      execFileSync("sips", ["-z", width, width, icon, "--out", path]);
    }
  }
  run("iconutil", "-c", "icns", iconset, "-o", join(resources, "Pliant.icns"));
  await writeFile(
    join(contents, "Info.plist"),
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>com.pliantsculpt.connector</string>
<key>CFBundleDisplayName</key><string>${title}</string>
<key>CFBundleName</key><string>${title}</string>
<key>CFBundleExecutable</key><string>${title}</string>
<key>CFBundleIconFile</key><string>Pliant.icns</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>${version.split("-")[0]}</string>
<key>CFBundleVersion</key><string>${version.split("-")[0]}</string>
<key>LSMinimumSystemVersion</key><string>14.0</string>
<key>LSApplicationCategoryType</key><string>public.app-category.graphics-design</string>
<key>NSHighResolutionCapable</key><true/>
</dict></plist>\n`,
  );
  macSign(join(resources, "pliant-mcp"));
  macSign(app);
  run("codesign", "--verify", "--deep", "--strict", app);
  return app;
}

async function diskImage(staged, installer) {
  await macBundle(staged);
  const folder = join(staged, "installers/mac-arm64");
  await symlink("/Applications", join(folder, "Applications"));
  run(
    "hdiutil",
    "create",
    "-ov",
    "-volname",
    title,
    "-srcfolder",
    folder,
    "-format",
    "UDBZ",
    installer,
  );
  if (signing) {
    macSign(installer);
    run(
      "xcrun",
      "notarytool",
      "submit",
      installer,
      "--keychain-profile",
      "pliant-notary",
      ...(process.env.MAC_SIGN_KEYCHAIN ? ["--keychain", process.env.MAC_SIGN_KEYCHAIN] : []),
      "--wait",
    );
    run("xcrun", "stapler", "staple", installer);
  }
}

async function debian(staged, installer) {
  const folder = join(staged, "installers/linux");
  const app = join(folder, "opt", title);
  const icons = join(folder, "usr/share/icons/hicolor/512x512/apps");
  const launch = join(folder, "usr/share/applications");
  await fresh(folder);
  for (const dir of [app, icons, launch, join(folder, "DEBIAN")])
    await mkdir(dir, { recursive: true });
  await cp(join(staged, "resources"), join(app, "resources"), { recursive: true });
  await copyFile(join(staged, "pliant-connector"), join(app, "pliant-connector"));
  await copyFile(icon, join(icons, "pliant-connector.png"));
  await writeFile(
    join(launch, "pliant-connector.desktop"),
    `[Desktop Entry]
Name=Pliant Connector
Exec="/opt/Pliant Connector/pliant-connector"
Icon=pliant-connector
Type=Application
Terminal=false
Categories=Graphics;
`,
  );
  await writeFile(
    join(folder, "DEBIAN/control"),
    `Package: pliant-connector
Version: ${version}
Architecture: amd64
Maintainer: Pliant
Section: graphics
Priority: optional
Depends: libgtk-3-0 | libgtk-3-0t64, libwebkit2gtk-4.1-0 (>= 2.41.0), libc6, xdg-utils
Description: Connect a local MCP assistant to Pliant in your browser
`,
  );
  // The 0.10.12 postrm unregisters the launcher even during upgrades. Restore
  // it at configure time and leave other registered alternatives alone.
  await writeFile(
    join(folder, "DEBIAN/postinst"),
    `#!/bin/sh
set -e
case "$1" in
  configure|abort-remove|abort-deconfigure)
    update-alternatives --install /usr/bin/pliant-connector pliant-connector '/opt/Pliant Connector/pliant-connector' 100
    ;;
esac
`,
    { mode: 0o755 },
  );
  await writeFile(
    join(folder, "DEBIAN/prerm"),
    `#!/bin/sh
set -e
if [ "$1" = remove ]; then
  update-alternatives --remove pliant-connector '/opt/Pliant Connector/pliant-connector'
fi
`,
    { mode: 0o755 },
  );
  run("dpkg-deb", "--root-owner-group", "-Zxz", "--build", folder, installer);
}

async function windows(staged, installer) {
  const app = join(staged, "installers/win-unpacked");
  await fresh(app);
  await cp(join(staged, "resources"), join(app, "resources"), { recursive: true });
  const exe = join(app, title + ".exe");
  const helper = join(app, "pliant-mcp.exe");
  await copyFile(join(staged, title + ".exe"), exe);
  await copyFile(join(staged, "resources/pliant-mcp.exe"), helper);
  await rm(join(app, "resources/pliant-mcp.exe"));
  function sign(file) {
    if (!signing) return;
    if (!process.env.WIN_SIGN_THUMBPRINT) throw new Error("No Windows signing certificate.");
    run(
      "signtool",
      "sign",
      "/sha1",
      process.env.WIN_SIGN_THUMBPRINT,
      "/fd",
      "SHA256",
      "/tr",
      "http://timestamp.digicert.com",
      "/td",
      "SHA256",
      file,
    );
  }
  sign(exe);
  sign(helper);
  run(
    "makensis",
    "/DAPP=" + app,
    "/DVERSION=" + version,
    "/DOUT=" + installer,
    join(import.meta.dirname, "windows.nsi"),
  );
  sign(installer);
}

export async function makeInstaller(staged) {
  const [arch, suffix, assemble] =
    {
      darwin: ["arm64", "mac-arm64.dmg", diskImage],
      win32: ["x64", "win-x64.exe", windows],
      linux: ["x64", "linux-x64.deb", debian],
    }[process.platform] ?? [];
  if (!assemble || process.arch !== arch)
    throw new Error("Run on Apple silicon, Windows x64 or Linux x64.");
  const name = "Pliant-Connector-" + version + "-" + suffix;
  const installer = join(staged, "installers", name);
  await assemble(staged, installer);
  const digest = createHash("sha256");
  for await (const chunk of createReadStream(installer)) digest.update(chunk);
  await writeFile(installer + ".sha256", digest.digest("hex") + "  " + name + "\n");
  console.log("Built " + installer);
}
if (import.meta.main) await makeInstaller(join(import.meta.dirname, "../work/connector"));
