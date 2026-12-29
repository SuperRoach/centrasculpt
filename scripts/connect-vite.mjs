import { caseDrawing } from "./connector-case.mjs";
import { socialHead } from "./social-head.mjs";

const repository = "SuperRoach/centrasculpt";
const platforms = [
  ["macOS", "Apple silicon · macOS 14+", "mac-arm64.dmg"],
  ["Windows", "Intel or AMD x64", "win-x64.exe"],
  ["Linux", "Ubuntu or Debian x64", "linux-x64.deb"],
];

// Validate published metadata once during the release build. A visitor's browser
// never needs to contact GitHub to find out whether an installer exists.
export async function connectorDownloads(tag, request = fetch) {
  if (!tag) return null;
  const match = /^connector-v(\d+\.\d+\.\d+)(-preview\.[1-9]\d*)?$/.exec(tag);
  if (!match)
    throw new Error(
      "Expected PLIANT_CONNECTOR_RELEASE=connector-vX.Y.Z or connector-vX.Y.Z-preview.N.",
    );
  const version = match[1];
  const preview = Boolean(match[2]);
  const response = await request(
    `https://api.github.com/repos/${repository}/releases/tags/${tag}`,
    {
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    },
  );
  if (!response.ok)
    throw new Error(`Could not verify connector release ${tag} (${response.status}).`);
  const release = await response.json();
  if (
    release.tag_name !== tag ||
    release.draft !== false ||
    release.prerelease !== preview ||
    !release.published_at
  )
    throw new Error(
      preview
        ? "The connector preview must be a published prerelease with the exact preview tag."
        : "The connector release must be published and stable.",
    );
  const file = (name) => {
    const asset = release.assets.find((item) => item.name === name);
    const url = `https://github.com/${repository}/releases/download/${tag}/${name}`;
    if (
      asset?.browser_download_url !== url ||
      asset.state !== "uploaded" ||
      !Number.isSafeInteger(asset.size) ||
      asset.size <= 0 ||
      !/^sha256:[a-f0-9]{64}$/.test(asset.digest)
    )
      throw new Error(`Missing or unexpected connector asset: ${name}`);
    return url;
  };
  const installers = platforms.map(([, , suffix]) => {
    const name = `Pliant-Connector-${version}-${suffix}`;
    return {
      url: file(name),
      checksum: file(`${name}.sha256`),
      signature: !preview && suffix.endsWith(".deb") ? file(`${name}.asc`) : null,
    };
  });
  return {
    version,
    installers,
    preview,
    notes: `https://github.com/${repository}/releases/tag/${tag}`,
  };
}

function downloadList(release) {
  let heading = "Installer preview";
  let description =
    "Public downloads aren’t available yet. You can try the example above without installing anything.";
  if (release?.preview) {
    heading = `Public preview · ${release.version}`;
    description =
      "These builds have no verified publisher signature. The Mac app is not notarized. macOS and Windows may warn you or block installation.";
  } else if (release) {
    heading = `Version ${release.version}`;
    description = "Install Pliant Connector on the computer where you run your assistant.";
  }
  const notes = release ? `<p><a href="${release.notes}">Release notes and checksums</a></p>` : "";
  const rows = platforms
    .map(([os, architecture, suffix], index) => {
      const file = release?.installers[index];
      const ext = suffix.slice(suffix.lastIndexOf("."));
      const label = `${os} ${ext}`;
      const checks = file
        ? `<div class="checks"><a href="${file.checksum}" aria-label="${os} SHA-256 checksum">SHA-256</a>${
            file.signature ? `<a href="${file.signature}">Linux signature</a>` : ""
          }</div>`
        : "";
      const action = file
        ? `<a class="button" href="${file.url}" aria-label="Download ${label}">Download ${ext} ↓</a>`
        : `<span class="pending">${ext} · Pending</span>`;
      return `<li><div><h3>${os}</h3><p>${architecture}</p></div>${checks}${action}</li>`;
    })
    .join("");
  return `<div><h2 id="downloads-title">Get the app</h2><p class="availability">${heading}</p>
    <p>${description}</p>${notes}</div><ul class="installers">${rows}</ul>`;
}

export function connectPlugin() {
  const social = socialHead({
    title: "Pliant Connector · Connect your AI assistant",
    description:
      "Use Codex, Claude Desktop or another local MCP client to measure and edit a Pliant project with your permission.",
    path: "connect/index.html",
  });
  const path = `connect/${social.fileName}`;
  let release;
  return {
    name: "pliant-connector",
    async buildStart() {
      release = await connectorDownloads(process.env.PLIANT_CONNECTOR_RELEASE);
    },
    transformIndexHtml(html) {
      return html
        .replace("<!-- connector-social -->", () => social.head)
        .replace("<!-- connector-case -->", () => caseDrawing(80) + caseDrawing(100))
        .replace("<!-- connector-preview -->", release && !release.preview ? "" : " · Preview")
        .replace("<!-- connector-downloads -->", () => downloadList(release));
    },
    generateBundle() {
      this.emitFile({ type: "asset", fileName: path, source: social.oembed });
    },
    configureServer(server) {
      server.middlewares.use(server.config.base + path, (_req, res) => {
        res.writeHead(200, { "Content-Type": "application/json" }).end(social.oembed);
      });
    },
  };
}
