// Release builds run on the target operating system. Publishing is intentionally separate.
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { access, writeFile } from "node:fs/promises";
import { join } from "node:path";
import metadata from "electron/package.json" with { type: "json" };
import { Arch, build, Platform } from "electron-builder";
import pkg from "../package.json" with { type: "json" };
import { helperName } from "./setup.mjs";

const plans = {
  darwin: ["arm64", "mac-arm64.dmg"],
  win32: ["x64", "win-x64.exe"],
  linux: ["x64", "linux-x64.deb"],
};
export async function makeInstaller(platform, staged) {
  const [arch, suffix] = plans[platform] ?? [];
  if (!arch || (platform === process.platform && process.arch !== arch))
    throw new Error("Run on Apple silicon, Windows x64 or Linux x64.");
  const signing = platform === process.platform && process.env.PLIANT_SIGN === "true";
  const windows = platform === "win32";
  const output = join(staged, "installers");
  const artifactName = "Pliant-Connector-" + pkg.version + "-" + suffix;
  const installer = join(output, artifactName);
  const binary = helperName(platform);
  const resources = join(staged, "resources");
  const runtime = join(import.meta.dirname, "node_modules/electron/dist");
  if (platform === process.platform) await access(join(runtime, "version"));

  await build({
    projectDir: import.meta.dirname,
    publish: "never",
    targets: Platform.fromString(platform).createTarget(undefined, Arch[arch]),
    config: {
      appId: "com.pliantsculpt.connector",
      productName: "Pliant Connector",
      directories: { app: join(staged, "app"), output },
      artifactName,
      icon: join(import.meta.dirname, "../public/icons/pliant-512.png"),
      electronVersion: metadata.version,
      electronDist: platform === process.platform ? runtime : undefined,
      npmRebuild: false,
      // The Apple silicon cross-build needs the newer bundle. On Windows use
      // makensis.exe directly so the .cmd wrapper cannot reparse quoted metadata.
      ...(platform === "win32" && process.platform === "darwin"
        ? { toolsets: { nsis: "1.2.1" } }
        : {}),
      asar: true,
      compression: "maximum",
      electronFuses: {
        runAsNode: false,
        enableNodeOptionsEnvironmentVariable: false,
        enableNodeCliInspectArguments: false,
        enableEmbeddedAsarIntegrityValidation: platform !== "linux",
        onlyLoadAppFromAsar: true,
        grantFileProtocolExtraPrivileges: false,
      },
      files: ["main.mjs", "preload.cjs", "ui/**"],
      extraResources: [
        { from: resources, to: ".", filter: windows ? ["**/*", "!" + binary] : ["**/*"] },
      ],
      extraFiles: windows ? [{ from: join(resources, binary), to: binary }] : [],
      forceCodeSigning: signing && platform !== "linux",
      mac: {
        target: ["dmg"],
        category: "public.app-category.graphics-design",
        minimumSystemVersion: "14.0.0",
        hardenedRuntime: signing,
        ...(signing ? {} : { identity: "-" }),
        notarize: false, // Submit the resulting DMG, then staple it before calculating the checksum.
      },
      dmg: { sign: signing },
      win: { target: ["nsis"], signExecutable: signing },
      nsis: { oneClick: true, perMachine: false, deleteAppDataOnUninstall: false },
      linux: { target: ["deb"], category: "Graphics", maintainer: "Pliant", syncDesktopName: true },
    },
  });

  await access(installer);
  if (signing && platform === "darwin") {
    const { notarize } = await import("@electron/notarize");
    const { APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD, APPLE_TEAM_ID } = process.env;
    if (!APPLE_ID || !APPLE_APP_SPECIFIC_PASSWORD || !APPLE_TEAM_ID)
      throw new Error("Missing Apple notarization credentials.");
    await notarize({
      appPath: installer,
      appleId: APPLE_ID,
      appleIdPassword: APPLE_APP_SPECIFIC_PASSWORD,
      teamId: APPLE_TEAM_ID,
    });
  }
  const digest = createHash("sha256");
  for await (const chunk of createReadStream(installer)) digest.update(chunk);
  await writeFile(installer + ".sha256", digest.digest("hex") + "  " + artifactName + "\n");
  console.log("Built " + installer);
}
if (import.meta.main)
  await makeInstaller(process.platform, join(import.meta.dirname, "../work/connector"));
