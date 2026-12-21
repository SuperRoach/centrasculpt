# Pliant

3D sculpting in your browser and VR

[Open Pliant](https://pliantsculpt.com/) · [Field guide](https://pliantsculpt.com/read-the-docs/)

[Intelligent modelling, enclosure corrections and assembly checks](docs/PHASE_15_INTELLIGENT_MODELLING.md)

Run `node scripts/intelligent-enclosure.mjs` to build and reopen an editable
Pi 4 enclosure. The project and measured fit report appear in `work/phase-15/`.
Run `node scripts/example-correction.mjs` to compare three post bore sizes,
apply the selected correction and export the editable project, measurements
and both STLs to `work/phase-15/corrected/`.
Run `node scripts/example-semantics.mjs` to trace each mounting post to
its hole, PCB and base. Open `work/phase-15/semantics/USB-housing.form`
in Layers or inspect the accompanying `model.json`.

For [visual inspection](docs/PHASE_15_INTELLIGENT_MODELLING.md#1512--desktop-and-webxr-visual-inspection),
open **Build → Assembly → Visual inspection** on desktop or **World → Visual inspection**
in WebXR. Point at a wall to measure it. Choose a thickness map, clearance
check, section or design review and run it on demand. Choose **Sculpt**
or release the Support stick in VR to return to the same brush.

For optional [manufacturing checks](docs/PHASE_15_INTELLIGENT_MODELLING.md#1511--manufacturing-profiles),
open **Export → Manufacturing profiles**. Run `node scripts/example-manufacturing.mjs`
to compare two example profiles on the USB housing. Run
`node scripts/manufacturing-coupon.mjs` to generate an editable hole gauge
and a verified STL. Both examples write to `work/phase-15/manufacturing/`.

[Live enclosure previews and display modes](docs/PHASE_11_8_LIVE_ENCLOSURE.md)

[Surface overlays, STL conversion, paired grips and measured limits](docs/PHASE_11_SCULPT_DETAIL.md)

[Phase 11 workspace, measurements and outstanding validation](docs/PHASE_11_SCULPT_WORKSPACE.md)

## Help and user guide

Click **Pliant → Help ↗** to open the guide in a new tab. Choose
**Start here → Install Pliant** for file associations, the offline checklist
and saving to disk. Under **Make parts**, choose **Inspect a case before printing**
to follow the visual inspection and profile comparison walkthrough.
For a quick overview, see [installation and offline use](#install-pliant-and-work-offline).
The guide is served at
`read-the-docs/` on the same site in development and included in the normal app
production build. Deploy the complete `dist/` directory. See the
[guide README](read-the-docs-pls/README.md) for standalone preview and authoring.


Pliant is a browser-based 3D sculpting and modelling app for desktop and WebXR. Build with clay brushes, editable primitives and Boolean operations, then save an editable project or export geometry for other tools and 3D printing. It uses TypeScript, Three.js and a signed distance field (SDF) sculpting engine.

## What you can do

- Choose **Sculpt → Sculpt overlay** to raise clay or carve a recess on an object. Surface picks follow the parent. Editing a grip leaves the enclosure dimensions, posts and bores editable.
- In **References**, select a closed STL and use **Convert to Clay** at 64³, 128³ or 192³. The copy uses the displayed size and pose. The original stays in the project.
- Sculpt with Add, Subtract, Smooth and deformation tools; use masks, colour painting, mirrors and a turntable.
- Save evaluated sculpts in Personal Shapes, restore portable `.cshapes` libraries, and choose **Use as Stamp** for Add/Subtract through desktop and XR Stamp controls. Saved masters retain their resolution; destination voxel spacing controls stamped detail.
- Assemble editable shapes with transforms, nested layer groups, live Booleans, arrays and procedural tubes.
- Work on desktop or enter VR in a compatible WebXR browser, with controller tools and workspace manipulation.
- Keep editable `.form` projects, use the browser Project Library, and export GLB, STL or a multi-part 3MF print plate.
- Connect a local AI assistant through MCP to inspect the scene, create and modify supported objects, generate enclosures and review proposed changes.

This is an actively developed prototype. Browser checks and automated tests do not establish compatibility or performance on every headset. See [development status](docs/DEVELOPMENT_STATUS.md) for current limits and outstanding hardware validation.

## Why run it yourself?

Self-hosting gives you a local editor you can change and an easy MCP connection to the scene open in your browser. The repository includes the bridge and adapter: start agent mode, register the adapter with your MCP client, and approve access in the editor. There is no separate modelling service to deploy.

The assistant works with the same modelling engine as the editor. It can inspect dimensions and objects, build supported geometry, and return scene previews while you review the result visually. The optional proposal workflow lets you approve an exact plan before it is applied.

Normal editing does not start the agent bridge. Agent mode is for local development on your own machine; it is not a public or multi-user hosted MCP service.

## Quick start

Install **Node.js 22.12+** and npm, then:

```sh
git clone https://github.com/SuperRoach/centrasculpt.git
cd centrasculpt
npm ci
npm run dev
```

Open the address printed by Vite, normally **http://localhost:5173**. Keep the terminal running while you edit.

Start with a brush or open the Shape Library to add geometry. Use the Layers panel to select and organise objects. Save an editable `.form` project before exporting; an exported mesh does not preserve the full editing workflow.

## Connect an AI assistant with MCP

Run this instead of the normal development command:

```sh
npm run dev:agent
```

1. Open the machine `.local` hostname printed in the terminal, the LAN IP shown by Vite if Windows cannot resolve `.local`, or `http://127.0.0.1:5173/` on the Mac itself. The editor and temporary bridge accept those addresses.
2. Configure your MCP client to launch `node` with the **absolute path** to `scripts/agent-mcp.mjs` as its argument. The adapter discovers the running session automatically.
3. In the editor's **Local agent access (development)** panel, choose **Approve connection**. Access starts read-only. Enable **Allow editing (includes Undo)** when you want the assistant to make changes.

For clients using an `mcpServers` configuration:

```json
{
  "mcpServers": {
    "pliant": {
      "command": "node",
      "args": ["/absolute/path/to/centrasculpt/scripts/agent-mcp.mjs"]
    }
  }
}
```

Replace the example path with your checkout location, then refresh or restart the client's MCP connection. Use an absolute path to Node too if your desktop client cannot find it.

Try asking “Create a small enclosure with a lid, mounting posts and cable openings, then save the project.” Once editing is enabled, an agent can create the complete enclosure and features directly in one Undo action. It can optionally dry-run or capture a preview first. Use a transaction ID and `waitForApply:false` for long modelling operations. Resize an enclosure and add, remove or change multiple features through one atomic `update_enclosure` call. Asynchronous jobs also handle PNG previews, current project saves, and native or part STL downloads.

For review before applying, ask the assistant to stage a proposal or enable **Review before applying** in Local agent access. You select **Approve this exact plan** in the browser, then the assistant applies it. A staged proposal always needs that separate approval. Use `get_connection_status` to check the current grant, background busy state and matching tool fingerprints. Use `list_agent_jobs` to recover active and recent job IDs. Closing or restarting a local MCP client preserves the current browser grant. For a moved component reference, `refit_component_features` updates all selected linked features atomically. Run `npm run test:agent:codex` to verify a fresh Codex MCP catalogue and isolated modelling workflow.

Only one browser tab owns the bridge at a time. **Revoke access** disconnects access; disabling **Allow editing** removes write permission. Keep session credentials private and keep the bridge local.

See the [MCP setup and tool reference](docs/PHASE_7_3_LOCAL_MCP.md), [proposal workflow](docs/PHASE_7_4_AGENT_PROPOSALS.md) and [visual inspection guide](docs/PHASE_7_4_2_VISUAL_INSPECTION.md) for details and troubleshooting.

## VR and access from another device

The normal development server listens on your network, so another device can open `http://<your-computer-ip>:5173` for desktop-style browser access, subject to hostname and firewall settings.

WebXR requires a secure context. Same-machine localhost can qualify; an ordinary HTTP LAN address does not. For a headset, follow the [Quest setup guide](docs/QUEST_WEBXR.md) or [PCVR guide](docs/PCVR_WEBXR.md). Configured HTTPS development runs with:

```sh
npm run dev:https
```

This uses port **5174** and requires the TLS configuration described in the guides. The headset must trust the certificate issuer; trusting it on your computer alone is insufficient.

### Phone passthrough

On a phone with immersive WebXR AR, open the HTTPS site, choose **Separate Layers**,
then **Passthrough → Enter Passthrough**. With screen overlay support, the model starts
in front of the phone. **Recenter** brings it back into the current view.

- **Inspect** starts selected. Tap a visible part to select and briefly outline its layer.
  Drag with one finger to rotate the view. Pinch to zoom or slide two fingers to move it.
- Choose **Add** or **Subtract** and tap or drag on the selected editable clay.
  Each stroke uses the current brush size and strength. **Undo** uses the project history.
- Choose **Move** to reshape the selected clay. Set **Size** to control how much clay
  the brush grabs. **Drag** pulls sideways, **Depth** pulls toward you on an upward
  swipe and pushes away on a downward swipe, **Elastic** gives a softer pull, and
  **Twist** turns the area as you drag left or right. Lift to apply one undoable edit.
  A second finger cancels the preview and starts view navigation. While the change
  is being applied, **Cancel** stops it.
- **Exit AR** restores the desktop view and keeps your edits. Save as usual.

Browsers that provide only WebXR screen rays support tap selection without the toolbar.
To test the toolbar with simulated AR, run `npm run build` followed by
`node scripts/xr-screen-browser-smoke.mjs` with Playwright Chromium installed.

## Saves, exports and deployment

Native `.form` saves preserve editable project data. The Project Library uses browser storage, so download project files you want to keep independently of that browser profile. GLB is useful for moving meshes into other 3D software; STL and print diagnostics support printing workflows. See the [printing guide](docs/PHASE_5_3_PRINTING.md).

To build the browser app and inspect the result locally:

```sh
npm run build
npm run preview
```

The browser build is written to `dist/` and can be served by a static web host. Use HTTPS for WebXR. The local MCP bridge belongs to `dev:agent`; deploying `dist/` does not deploy that bridge.

## Print an enclosure and lid together

Choose **Export… → 3MF → All visible parts**. Each visible printable part becomes a separate named mesh in one millimetre-scale file. Generated enclosure bases and lids are already marked. For other assemblies use **Assembly / Fit** to mark each printable part. Without marked parts, a visible export produces a single object.

Pliant measures the flat faces that can touch the bed and favours the outside of an enclosure when contact areas are close. Usually the base stays upright and the lid flips onto its outer face. Override the bed face for each part if the finish, supports or strength need a different orientation. Dark green shows estimated contact. These rotations and translations apply to the export only.

The rectangular bed defaults to 256 × 256 mm. Set the usable width and depth for your printer. Pliant keeps 5 mm around the plate and 6 mm between bounding boxes. If it cannot fit the objects, hide some parts or change the orientation. It never shrinks them to fit. Check height, keep-out zones, print supports, material and the first layer in your slicer.

Choose **Download 3MF** or save to the project folder. Open the file in Bambu Studio or another 3MF slicer and review the part reports. This is a [3MF Core](https://3mf.io/wp-content/uploads/sites/55/2025/02/3MF_Core_Specification_v1.3.0.pdf) model for slicing. It contains no printer presets or toolpaths. Keep the `.form` for editing.

## Install Pliant and work offline

Installing gives you an app icon and a separate editor window. On supported desktops you also get file associations and shortcuts from the app icon. You can still edit offline, use file and folder tools, detach panels and prepare print plates in a compatible browser tab.

Open the production build over HTTPS or on localhost. Choose **Pliant → Install Pliant**. On desktop Chrome or Edge, install the app and choose Pliant under **Open With** for a `.form` file. You can make it the default in your operating system. On a Mac use **Get Info → Open with → Pliant → Change All**. File association support varies by browser and operating system.

- **Open .form…** or drop one file onto the editor to work on a project directly. The project menu shows the active filename. **Import .form** still adds a separate copy to the browser library.
- **Save to File** picks a destination for a new project. With an open file, **Cmd/Ctrl+S** and the disk button update it after permission is granted. With no file attached, both keep the existing browser-library behaviour.
- **Save As…** or **Cmd/Ctrl+Shift+S** selects a new file for future saves. If another app changes the file, choose a different destination. Browsers without file writing support offer a named download. **Save in Browser** and recovery never overwrite your disk file.
- Wait for **Ready offline** in the project menu before disconnecting. The editor, processing workers, sounds and Help are available offline. Local project files stay outside the service worker cache. Storage eviction or clearing site data can remove offline assets and browser saves. Keep portable backups.

### Desktop workspace and devices

Open the **Pliant** menu to find the following tools.

| Tool | How to use it |
| --- | --- |
| **Project folders & recent files…** | Enter a filename and choose **Save in folder…** or use **Open folder…** and select a project. Cmd/Ctrl+S preserves the previous file in `Versions/` before updating the working `.form`. **View versions** opens an independent copy. Use **Save As…** with a new name to keep that copy. |
| **Copy preview & references** | Save a rendered thumbnail when available and original image or STL assets under `Previews/` and `References/`. The editable `.form` still embeds the references. |
| **Export…** | After preparing a model or a printable part, choose **Save in Exports** to write it and any STL print report to the project folder. Without a project folder, **Save to folder…** can target a folder watched by your slicer. Pliant numbers duplicate filenames. |
| **Quest handoff…** | Use a short pairing code to send a copy in either direction before entering immersive VR. Requires the [opt-in pairing service](docs/quest-handoff.md) on a trusted network. On static hosts use a portable file. |
| **Detach panels…** | Move the live Layers inspector or image viewer to [another window](docs/detachable-windows.md). Closing the window docks the inspector. |
| **Printer…** | Check the printer state and upload an externally sliced text `.gcode` file to [OctoPrint or Moonraker](docs/printer.md). Start the job at the printer. No printer requests run until you connect. |

Folder access needs a compatible desktop browser. A plain **Open .form…** or OS launch authorises a single file. Use **Open folder…** or the folder entry in **Recent files** to enable versioning. The eight most recent handles stay in this browser profile and may require permission again. **Clear list** leaves files on disk. Version files accumulate until you remove them yourself. **Request persistent storage** asks the browser to protect local saves against automatic eviction. Keep separate backups.

Where the installed app supports shortcuts, right-click the app icon for New Project, recent files, Quest handoff or the Library. An STL opens as a reference. A `.cshapes` file opens a backup preview with an explicit import confirmation. Both can be dropped onto the editor along with PNG and JPEG references, one file at a time.

Serve the whole `dist/` directory including `sw.js`, `manifest.webmanifest` and `icons/`. Set `CENTRA_PAGES_BASE=/centrasculpt/` at build time when deploying to that subdirectory. Close all open Pliant tabs and app windows to apply a waiting update. The offline worker runs only in production builds so it cannot mask changes on the development server.

## Useful development commands

Open the [Pliant brand guide](docs/brand.html) directly in your browser, even offline. The [editable template](docs/brand.html.in) and shared logo source are in the repository. Run `npm run brand` with Playwright Chromium installed to regenerate the guide, logos, icons and social preview. This also creates `work/Pliant Brand Guide.html` and `work/Pliant Brand Kit.zip`.

The editor and each help page publish Open Graph, Twitter and oEmbed link previews. GitHub Pages supplies the public URL. For another host, set `PLIANT_SITE_URL` to the full public URL including any subdirectory when building. The default is `https://pliantsculpt.com/` with the configured Pages base path.

For new editor controls, see the [Pliant Desktop UI Standard](docs/DESKTOP_UI.md) and its [interactive examples](docs/desktop-ui.html).

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the browser editor |
| `npm run dev:agent` | Start the editor with the optional local MCP bridge |
| `npm run build` | Type-check and create the production browser build |
| `npm run test:plate:browser` | Check offline 3MF export, part placement and native project preservation after building |
| `npm run test:pwa:browser` | Check the production build in Chromium after `npm run build` |
| `npm run test:quick` | Run a small smoke test set |
| `npm test -- <substring>` | Run matching test files |
| `npm run check` | Run formatting, lint, strict types, build and the full test suite |
| `npm run example:headless` | Generate a native project and STL diagnostics without a browser |
| `npm run example:enclosure` | Generate a two-part enclosure and print outputs |

See [DEVELOPMENT.md](DEVELOPMENT.md) and the [testing guide](docs/TESTING.md) for contributor workflows. The [modelling API reference](docs/MODELLING_COMMANDS.md) describes programmatic modelling without the MCP transport.

## More information

- [What's new](WHATS_NEW.md)
- [Development status and known limitations](docs/DEVELOPMENT_STATUS.md)
- [Roadmap](docs/ROADMAP.md)
- [Local MCP setup](docs/PHASE_7_3_LOCAL_MCP.md)
- [Quest / WebXR setup](docs/QUEST_WEBXR.md)
