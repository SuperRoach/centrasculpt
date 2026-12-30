import assert from "node:assert/strict";
import { test } from "node:test";
import { connectorDownloads } from "../scripts/connect-vite.mjs";

const tag = "connector-v1.2.3";
const previewTag = `${tag}-preview.12`;
const downloads = "https://github.com/SuperRoach/pliantsculpt/releases/download/";
const prefix = `${downloads}${tag}/`;
const names = ["mac-arm64.dmg", "win-x64.exe", "linux-x64.deb"].map(
  (suffix) => `Pliant-Connector-1.2.3-${suffix}`,
);
function sampleRelease(releaseTag = tag) {
  const prerelease = releaseTag === previewTag;
  const files = [...names, ...names.map((name) => `${name}.sha256`)];
  if (!prerelease) files.push(`${names[2]}.asc`);
  return {
    tag_name: releaseTag,
    draft: false,
    prerelease,
    published_at: "2026-06-01T00:00:00Z",
    assets: files.map((name) => ({
      name,
      state: "uploaded",
      browser_download_url: `${downloads}${releaseTag}/${name}`,
      size: 1024,
      digest: `sha256:${"a".repeat(64)}`,
    })),
  };
}

test("no connector release tag means no requests, installers or inferred latest tag", async () => {
  const unexpected = () => assert.fail("An unconfigured build must work offline");
  assert.equal(await connectorDownloads("", unexpected), null);
  for (const invalid of [
    "latest",
    "connector-v2.0.0-rc.1",
    "connector-v1.2.3-preview",
    "connector-v1.2.3-preview.0",
    "connector-v1.2.3-preview.01",
    "connector-v1.2.3-preview.-1",
    "connector-v1.2.3-preview.1.2",
    "connector-v1.2.3-preview.1/other",
    "connector-v1.2.3/other",
    "https://example.com",
  ])
    await assert.rejects(
      connectorDownloads(invalid, unexpected),
      /Expected PLIANT_CONNECTOR_RELEASE/,
    );
});

test("connector builds use only the pinned public release and its three native packages", async () => {
  const result = await connectorDownloads(tag, async (url, options) => {
    assert.equal(url, `https://api.github.com/repos/SuperRoach/pliantsculpt/releases/tags/${tag}`);
    assert.equal(options.redirect, "error");
    return Response.json(sampleRelease());
  });
  assert.equal(result.version, "1.2.3");
  assert.equal(result.preview, false);
  assert.deepEqual(
    result.installers.map((file) => file.url),
    names.map((name) => prefix + name),
  );
  assert.deepEqual(
    result.installers.map((file) => file.checksum),
    names.map((name) => `${prefix}${name}.sha256`),
  );
  assert.equal(result.installers[2].signature, `${prefix}${names[2]}.asc`);
});

test("a pinned public preview offers all three installers and checksums without a signature", async () => {
  const result = await connectorDownloads(previewTag, async (url) => {
    assert.equal(
      url,
      `https://api.github.com/repos/SuperRoach/pliantsculpt/releases/tags/${previewTag}`,
    );
    return Response.json(sampleRelease(previewTag));
  });
  assert.equal(result.version, "1.2.3");
  assert.equal(result.preview, true);
  const base = `${downloads}${previewTag}/`;
  assert.equal(result.installers.length, names.length);
  for (const [index, name] of names.entries()) {
    const installer = result.installers[index];
    assert.equal(installer.url, base + name);
    assert.equal(installer.checksum, `${base}${name}.sha256`);
    assert.equal(installer.signature, null);
  }
});

test("the whole build fails for an incomplete, mismatched or unavailable connector release", async () => {
  await assert.rejects(
    connectorDownloads(tag, async () => new Response("", { status: 404 })),
    /Could not verify/,
  );
  for (const change of [
    (release) => {
      release.draft = true;
    },
    (release) => {
      release.prerelease = !release.prerelease;
    },
    (release) => {
      release.tag_name = "connector-v1.2.4";
    },
    (release) => {
      release.published_at = null;
    },
    (release) => release.assets.pop(),
    (release) => release.assets.splice(1, 1),
    (release) => release.assets.splice(3, 1),
    (release) => {
      release.assets[3].digest = "sha256:bad";
    },
    (release) => {
      release.assets[0].browser_download_url = "https://example.com/installer";
    },
    (release) => {
      release.assets[1].digest = null;
    },
    (release) => {
      release.assets[2].size = 0;
    },
    (release) => {
      release.assets[0].state = "open";
    },
  ]) {
    for (const releaseTag of [tag, previewTag]) {
      const release = sampleRelease(releaseTag);
      change(release);
      await assert.rejects(
        connectorDownloads(releaseTag, async () => Response.json(release)),
        /published and stable|published prerelease|unexpected connector asset/,
      );
    }
  }
});
