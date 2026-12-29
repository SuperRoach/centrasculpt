# Pliant Connector downloads

The editor and the desktop app share the static `/connect/` page. Build the website from the repository root with `npm run build`. With `PLIANT_CONNECTOR_RELEASE` unset, the page includes the setup guide, an interactive sizing example and the planned systems. There are no download links or release lookups.

## Publish a public preview

1. Run the [manual installer workflow](../.github/workflows/connector.yml) with signing off. Use all three native builds from the same commit. Confirm their helper tests pass, check the package names and architectures, and verify each SHA-256 file.
2. With publication approval, create a GitHub **prerelease** targeting that commit. Use `connector-vX.Y.Z-preview.N`, where N starts at 1. Attach the three installers and their three checksum files using the numeric X.Y.Z version in the filenames. Describe testing limits and state that the builds lack trusted publisher signatures and Mac notarization.
3. Verify the uploaded files against the local checksums. Pin the exact prerelease tag in the `PLIANT_CONNECTOR_RELEASE` repository variable and deploy the approved site. Check that the page shows the public preview notice and all six links. No Linux signature is advertised for a preview.

The preview and stable channels use separate tags. Publish a new signed release for stable distribution.

## Enable downloads for a stable release

1. Test all three installers and their upgrades against the public editor and bundled editor. Check Mac signing and notarization, Windows signing and the Linux signature. Record the supported versions, the Linux signing key fingerprint and verification instructions in the release notes.
2. After receiving publication approval, publish a stable release in `SuperRoach/centrasculpt`. Use a tag of the form `connector-vX.Y.Z`. Attach these seven files, using the same numeric version throughout.
   - `Pliant-Connector-X.Y.Z-mac-arm64.dmg` and its `.dmg.sha256` file.
   - `Pliant-Connector-X.Y.Z-win-x64.exe` and its `.exe.sha256` file.
   - `Pliant-Connector-X.Y.Z-linux-x64.deb`, its `.deb.sha256` file and its detached `.deb.asc` signature.
3. Download the published files, verify their signatures and compare checksums against the tested builds. Keep the binaries outside the website’s `dist` directory and offline cache.
4. Set the GitHub Actions repository variable `PLIANT_CONNECTOR_RELEASE` to the approved tag. The Pages workflow reads this value during the build. A variable change alone does not redeploy the website. Run the workflow on the approved revision of `main` when authorised.
5. Check the live page, links, installer version and connection through both editors on clean profiles. Visit the download page again from an existing offline installation after it has refreshed.

During an enabled build, [the Vite plugin](../scripts/connect-vite.mjs) checks the [published GitHub release metadata](https://docs.github.com/en/rest/releases/releases#get-a-release-by-tag-name). It stops for a missing release, a draft, a mismatched release channel, unexpected URLs or missing upload metadata. It checks the presence of SHA-256 digests. Actual file verification and OS signing checks remain separate release steps.

## Withdraw downloads

Clear the variable and rebuild the approved site, or pin the previous compatible release and rebuild. Check a refreshed browser and a previously cached tab. Removing the links leaves installed connectors running. Tell affected users to disconnect and save a separate `.form` backup before updating. Check file compatibility before suggesting a downgrade.

If website pairing must also be suspended, restore a tested static site build without the pairing controls. Verify that a fresh tab can open a sample project, make an edit and undo it without contacting the connector. An already open or offline tab can keep its earlier controls. Ask affected users to revoke access, close those tabs and reopen the updated site after backing up their work. Restore pairing only with a compatible editor and installer, then check read-only access and disconnect again.

## Local checks

Run `node --test tests/connect-page.test.mjs` for release metadata checks. After the main build, run `npm run test:brand:browser` for the About link, keyboard example and client guides. The Pages tests check generated links, previews and the configured base path.
