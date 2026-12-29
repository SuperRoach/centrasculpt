# Pliant Connector

Install Pliant Connector on the same computer as your browser and MCP client. Open the app, choose a setup guide and leave the connector running.

- For **Codex**, choose **Set up Codex** to configure the installed `pliant` server and remember approval for all of its current and future tools. Restart Codex. This setting persists between sessions. Individual tool rules and managed policies can still require confirmation.
- For **Claude Desktop**, save Pliant.mcpb and install it in the Extensions settings. The [extension](https://github.com/modelcontextprotocol/mcpb/blob/main/MANIFEST.md) contains a copy of the platform helper. Reinstall it after upgrading. If your organization blocks custom extensions, check its policy with your administrator.
- For **Other MCP**, merge the supplied entry into the client’s configuration. Keep the path and argument as separate values. For example, `Other MCP` is a single argument.

To manage Codex permissions yourself, use **Manual settings**. Copy the command and argument into separate fields for a local stdio MCP server named `pliant`. For an existing installation, check that the command points to the installed helper and the argument is `Codex`. Keep any custom approval rules you want to retain.

To remember approvals manually, choose **Copy rule** and place `default_tools_approval_mode = "approve"` directly below `[mcp_servers.pliant]` in your Codex `config.toml`. Replace an existing value instead of adding a duplicate. Remove that line to restore the default prompt behaviour. Restart Codex after changes. See the [Codex MCP settings](https://learn.chatgpt.com/docs/extend/mcp?surface=cli).

Choose **Open local editor** or **Open website**. In your project, choose **Pliant → Connect assistant…**. Ask the Codex chat you want to “Connect to Pliant”. Check the three digits, site and project in Pliant Connector, then click **Connect** for your assistant. You start read-only. Older editors and connectors show six digits. Always match the full number.

With several assistants open, Pliant preselects a single requesting Codex chat. If several chats ask, pick the connection name from `get_connection_status.connectionName`. Use **Change** to override a suggestion. A request never switches an active connection.

For the website, optionally select **Remember pairing for Codex** before clicking **Connect**. This authorizes any chat using the Codex helper to request a connection to any project open in that browser. It applies to the Codex setup on this computer, across chats. Restart Codex after updating the app. With Connector running and one website editor tab open, ask the chat to “Connect to Pliant”. The helper calls `connect_to_pliant` once. Passive status checks, project reads and discovery cannot trigger automatic pairing. Ambiguous requests require a manual choice.

Connector stores a digest for one browser. The website stores its pairing key in this browser’s local site data and checks for requests while available. Each connection gets a new session token. **Forget pairing** in Connector disables future automatic connections. **Disconnect** ends the active session. Replacing the remembered browser or clearing its site data requires a fresh manual pairing.

Turn on **Allow editing** for direct changes, Undo, Redo, saves, renames and exports. Turn it off to return to read-only access. If you want to approve each action, select **Review before applying** before enabling editing. A proposal you explicitly request always needs review.

On the website, **Remember editing for Codex** restores your editing mode after each approved pairing in this browser. It applies to every project and chat you connect under that assistant type. Codex, Claude Desktop and Other MCP have separate preferences. All Other MCP clients share one preference. Uncheck the option to forget it, or turn off editing to forget it and go read-only immediately.

Disconnect before switching. If a job is running you can wait or cancel it. The bundled local editor always requires manual pairing and starts read-only. Use a `.form` file to move between the local and website libraries. The selected assistant can send tool results to its provider.

To remove the connector, disconnect, remove its MCP entry or extension from each assistant and uninstall the app. Keep your browser profile and site data to retain the libraries. Export valuable projects first.

## Development

Build with the official Node.js 26 distribution and its license file, plus Go 1.27. End users do not need either toolchain. From the repository root, build the editor first. On an existing development checkout keep any work in progress and avoid replacing dependencies in use by another build.

```sh
npm ci --ignore-scripts
npm --prefix desktop ci --ignore-scripts
npm run build
npm --prefix desktop run stage
(cd desktop/native && go test -mod=readonly ./...)
npm --prefix desktop test
npm --prefix desktop run smoke
node desktop/package.mjs
```

The last command packages the staged app. Use `npm --prefix desktop run package` to repeat staging and packaging after a source change. If the editor changed, rebuild it first. Run `npm --prefix desktop start` for a development window. The smoke test needs a graphical desktop, leaves setup screenshots under `work/connector/` and briefly uses port 43126. Close other connector instances before the test.

- The staged shell serves only its own UI through a private Electron protocol. A sandboxed renderer has a narrow preload API. It opens only the bundled editor or the fixed Pliant website in the default browser.
- The native stdio helper uses the Go MCP SDK. Staging generates `desktop/native/catalog.json` from the JavaScript adapter and embeds it for offline discovery. Run staging before Go tests and whenever the tool schemas change. Each chat needs its own stateful MCP session because a grant belongs to a single helper connection.
- The local editor serves large assets from a single Brotli-compressed copy. Browsers that request uncompressed data get the original bytes. Keep the hidden `.br` directory and its index when inspecting builds. The website uses the regular production build.
- Keep the helper path stable across updates. On macOS drag the app into Applications before setting up an assistant. The helper is under `Contents/Resources`. On Windows it sits beside the application executable. On Linux it lives in `/opt/Pliant Connector/resources`.
- Preserve `http://127.0.0.1:43126` across releases so existing browser profiles can reopen local projects. A different port would address a different library.

## Installer candidates

The [manual workflow](../.github/workflows/connector.yml) stages and tests the helper on Apple silicon, Windows x64 and Ubuntu x64. It uploads build artifacts only. The default builds have no trusted publisher signature. A local Mac build uses an ad hoc signature.

Mac notarization is deferred until the stable release. See the [public preview and stable release instructions](../connect/README.md). Signed mode runs on main with the `connector-signing` environment. Restrict the environment to trusted release maintainers. Configure certificates and keys as environment secrets. Signing on macOS submits the DMG to Apple for notarization. The workflow does not publish downloads.

| Platform | Output | Signing inputs |
| --- | --- | --- |
| Apple silicon | `mac-arm64.dmg` | `MAC_CERTIFICATE` as a base64 Developer ID Application P12, `MAC_CERTIFICATE_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` |
| Windows x64 | `win-x64.exe` | `WINDOWS_CERTIFICATE` as a base64 Authenticode PFX, `WINDOWS_CERTIFICATE_PASSWORD` |
| Debian and Ubuntu x64 | `linux-x64.deb` | `DEB_SIGNING_KEY` as an armored OpenPGP private key, `DEB_SIGNING_PASSPHRASE` |

The filename prefix is `Pliant-Connector-<version>-`. Each build produces a `.sha256` file next to the installer. A signed Linux build also produces `.deb.asc`. Distribute the verified public key fingerprint separately. Keep installers outside the website’s `dist` directory.

For local previews on Apple silicon, stage once. Go cross-compiles the helper without external target runtimes. Run `node desktop/cross-preview.mjs linux` and `node desktop/cross-preview.mjs win32`. These unsigned previews go to `work/connector/cross/<platform>/installers/`. Use native builds for release testing.

## Before stable distribution

1. Record the commit, editor and helper versions, supported clients and target browsers. Verify checksums and signatures on the files downloaded for a pilot.
2. On clean macOS 14 Apple silicon, Windows 11 x64, Ubuntu Desktop 24.04 and 26.04 LTS x64, and Debian 13 x64, install through the graphical installer. Check Codex, Claude Desktop and an independent local MCP client against both editors. Record any limitations in the supported combinations.
3. Measure the 80 mm case, allow editing, resize it to 100 mm and undo. With remembered Codex approvals, check for unexpected prompts. Repeat with **Review before applying** and check each action requires its own approval. Switch assistants and verify read-only access. Check a declined pairing, background jobs during disconnect, manual sculpting and recovery after sleep. Repeat after upgrading without losing a library or changing the command path.
4. After explicit publication approval, verify the versioned GitHub release files and enable the matching `PLIANT_CONNECTOR_RELEASE` tag for the website build. Rehearse disabling downloads, restoring the prior site and giving affected users disconnect instructions. Removing a download cannot update existing installations.
