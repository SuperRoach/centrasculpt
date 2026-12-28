import assert from "node:assert/strict";
import { test } from "node:test";
import { connectorDownloads } from "../scripts/connect-vite.mjs";

const tag = "connector-v1.2.3";
const prefix = `https://github.com/SuperRoach/centrasculpt/releases/download/${tag}/`;
const names = ["mac-arm64.dmg", "win-x64.exe", "linux-x64.deb"].map(
  (suffix) => `Pliant-Connector-1.2.3-${suffix}`,
);
function sampleRelease() {
  return {
    tag_name: tag,
    draft: false,
    prerelease: false,
    published_at: "2026-06-01T00:00:00Z",
    assets: [...names, ...names.map((name) => `${name}.sha256`), `${names[2]}.asc`].map((name) => ({
      name,
      state: "uploaded",
      browser_download_url: prefix + name,
      size: 1024,
      digest: `sha256:${"a".repeat(64)}`,
    })),
  };
}

test("no connector release tag means no requests, installers or inferred latest tag", async () => {
  const unexpected = () => assert.fail("A preview must work offline");
  assert.equal(await connectorDownloads("", unexpected), null);
  for (const invalid of [
    "latest",
    "connector-v2.0.0-rc.1",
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
    assert.equal(url, `https://api.github.com/repos/SuperRoach/centrasculpt/releases/tags/${tag}`);
    assert.equal(options.redirect, "error");
    return Response.json(sampleRelease());
  });
  assert.equal(result.version, "1.2.3");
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
      release.prerelease = true;
    },
    (release) => {
      release.tag_name = "connector-v1.2.4";
    },
    (release) => {
      release.published_at = null;
    },
    (release) => release.assets.pop(),
    (release) => release.assets.splice(3, 1),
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
    const release = sampleRelease();
    change(release);
    await assert.rejects(
      connectorDownloads(tag, async () => Response.json(release)),
      /published and stable|unexpected connector asset/,
    );
  }
});
