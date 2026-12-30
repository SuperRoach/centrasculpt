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
open **Build → Assembly → Visual inspection** on desktop or **Build → Visual inspection**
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

A green dot beside **Pliant** means there are new release notes. Open **Pliant → What’s New**
to read the updates and clear the dot in this browser. **Settings → What’s New** keeps the full history.

Click **Pliant → Help ↗** to open the guide in a new tab. Choose
[place a model in AR](https://pliantsculpt.com/read-the-docs/quest.html#tracked-ar)
for phone placement, lighting and depth tools, or
**Start here → Install Pliant** for file associations, the offline checklist
and saving to disk. Under **Make parts**, choose **Inspect a case before printing**
to follow the visual inspection and profile comparison walkthrough.
For a quick overview, see [installation and offline use](#install-pliant-and-work-offline).
The guide is served at
`read-the-docs/` on the same site in development and included in the normal app
production build. Deploy the complete `dist/` directory. See the
[guide README](read-the-docs-pls/README.md) for standalone preview and authoring.


Pliant is a browser-based 3D sculpting and modelling app for desktop and WebXR. Build with clay brushes, editable primitives and Boolean operations, then save an editable project or export geometry for other tools and 3D printing. It uses TypeScript, Three.js and a signed distance field (SDF) sculpting engine.

## Sculpting a face

Shape the head, jaw and cheeks on the default 64³ sparse sphere. Choose
**Sculpt → Resolution & detail → Refine a copy** to halve the sample spacing.
In VR, choose **Layers → More → Increase Res → Refine a copy**.
Use 127³ for the nose and eye sockets, then refine again to 253³ and shrink
the brush for eyelids and lips. Each copy hides its source. Undo restores it.

Projects can hold 40 modelling layers and eight attached sculpt regions.
All share a limit of 3.5 million voxel-surface triangles, including hidden
copies. Memory and sparse page limits still apply. A 128³ start refines
to 255³. A 192³ start can reach 383³ but leaves little space for growth on
a full head. Keep a .form backup before moving to an older build.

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

### Pliant Connector preview

Pliant Connector runs on the same computer as your browser and assistant. The desktop app includes the editor and MCP helper. Users with an installer do not need Node.js or a checkout. [Download the public preview](https://pliantsculpt.com/connect/#downloads) for Apple silicon Macs, Windows x64 or Debian and Ubuntu x64. These builds lack trusted publisher signatures and Mac notarization. See the [desktop setup and build instructions](desktop/README.md) and [website release instructions](connect/README.md).

1. Open Pliant Connector and leave it running. Choose **Set up Codex** to remember approval for all current and future tools on the `pliant` server, then restart Codex. You can also use **Manual settings** or follow the **Claude Desktop** or **Other MCP** guide.
2. Open your project in the local editor or on [pliantsculpt.com](https://pliantsculpt.com/). Choose **Pliant → Connect assistant…**. The local and website libraries are separate. Transfer a project using its editable `.form` file.
3. In the Codex chat you want, ask “Connect to Pliant”. The connector preselects the requesting chat. If several chats request access, choose the connection name returned by `get_connection_status`. Check the matching number, project and site in Pliant Connector, then click **Connect**. Each connection starts read-only. Try asking “How wide is this part in millimetres? Leave the model unchanged.”
4. Turn on **Allow editing** for direct changes during this connection, including Undo, Redo, saves, renames and exports. To approve each action individually, select **Review before applying** before enabling editing.
5. On the website, optionally check **Remember editing for Codex**. After you approve a pairing, this browser restores direct editing or review for every project and chat you connect under that assistant type. Uncheck it to forget future editing or turn off **Allow editing** to also go read-only immediately.
6. To skip manual pairing on the website, check **Remember pairing for Codex** in Connector before the first Connect click. Next time, leave one project open in that browser with Connector running. Ask Codex to “Connect to Pliant”. Any requesting Codex chat can connect to the open project and use its remembered editing mode.
7. Disconnect to switch assistants or editors. If a job is running, wait for it or cancel it. **Forget pairing** in Connector requires confirmation on future connections.

Only the approved tab and project are shared. The connector runs locally, and the assistant may send tool results, including images, to its provider. The bundled editor uses `http://127.0.0.1:43126`. Keep this address stable to retain access to its browser library.

For a local integration check, run `npm run test:connector` and, after a build, `npm run test:connector:browser` with Playwright Chromium and OpenSSL available. After staging the desktop app, add `-- --helper=work/connector/resources/pliant-mcp --codex` to the browser command to test the packaged helper with a local Codex installation on macOS or Linux.

### Developer setup

To use the development bridge from a checkout, run this instead of the normal development command:

```sh
npm run dev:agent
```

1. Open the machine `.local` hostname printed in the terminal, the LAN IP shown by Vite if Windows cannot resolve `.local`, or `http://127.0.0.1:5173/` on the Mac itself. The editor and temporary bridge accept those addresses.
2. Configure your MCP client to launch `node` with the **absolute path** to `scripts/agent-mcp.mjs` as its argument. The adapter discovers the running session automatically.
3. In the editor's **Local agent access (development)** panel, choose **Approve connection**. Access starts read-only. Enable **Allow editing** when you want the assistant to make changes.

For clients using an `mcpServers` configuration:

```json
{
  "mcpServers": {
    "pliant_dev": {
      "command": "node",
      "args": ["/absolute/path/to/centrasculpt/scripts/agent-mcp.mjs"]
    }
  }
}
```

Keep the development server separate from the installed `pliant` entry. Replace the example path with your checkout location, then refresh or restart the client's MCP connection. Use an absolute path to Node too if your desktop client cannot find it.

Try asking “Create a small enclosure with a lid, mounting posts and cable openings, then save the project.” Once editing is enabled, an agent can create the complete enclosure and features directly in one Undo action. It can optionally dry-run or capture a preview first. Use a transaction ID and `waitForApply:false` for long modelling operations. Resize an enclosure and add, remove or change multiple features through one atomic `update_enclosure` call. Asynchronous jobs also handle PNG previews, current project saves, and native or part STL downloads.

For review before applying, ask the assistant to stage a proposal or enable **Review before applying** in Local agent access. You select **Approve this exact plan** in the browser, then the assistant applies it. A staged proposal always needs that separate approval. Use `get_connection_status` to check the current grant, background busy state and matching tool fingerprints. Use `list_agent_jobs` to recover active and recent job IDs. Closing or restarting a local MCP client preserves the current browser grant. For a moved component reference, `refit_component_features` updates all selected linked features atomically. Run `npm run test:agent:codex` to verify a fresh Codex MCP catalogue and isolated modelling workflow.

Only one browser tab owns the bridge at a time. **Revoke access** disconnects access; disabling **Allow editing** removes write permission. Keep session credentials private and keep the bridge local.

See the [MCP setup and tool reference](docs/PHASE_7_3_LOCAL_MCP.md), [proposal workflow](docs/PHASE_7_4_AGENT_PROPOSALS.md) and [visual inspection guide](docs/PHASE_7_4_2_VISUAL_INSPECTION.md) for details and troubleshooting.

## VR and access from another device

See [VR tool palette and controller shortcuts](docs/VR_MENUS.md) for primary and secondary brushes, mode changes and settings. In the editor, open **Help → VR tool palette and shortcuts** to explore the icons.

The normal development server listens on your network, so another device can open `http://<your-computer-ip>:5173` for desktop-style browser access, subject to hostname and firewall settings.

WebXR requires a secure context. Same-machine localhost can qualify; an ordinary HTTP LAN address does not. For a headset, follow the [Quest setup guide](docs/QUEST_WEBXR.md) or [PCVR guide](docs/PCVR_WEBXR.md). Configured HTTPS development runs with:

```sh
npm run dev:https
```

This uses port **5174** and requires the TLS configuration described in the guides. The headset must trust the certificate issuer; trusting it on your computer alone is insufficient.

### Sculpt on a phone

Open the arrow beside **Fit all** and choose **Full screen** to sculpt without a camera.
To see the clay in front of you, open the HTTPS site on your phone and tap **Enter AR**.
If you see **AR options** instead, choose **Use camera** and allow camera access.
Both views open with the model centred. You can sculpt straight away or use
**Settings → Recenter** to bring it back into view.
In Boolean preview, choose **Settings → Edit separate layers** before sculpting.

- In **Inspect**, tap a visible part to select and briefly outline its layer.
  Drag with one finger to rotate the view. Pinch to zoom, slide two fingers to pan or tap
  with two fingers to undo. These two-finger gestures also work on the regular sculpt canvas.
- Tap the tool button or drag from it to choose **Add**, **Subtract**, **Smooth** or **Paint**.
  Adjust the brush and paint colour in **Settings**. Drag on clay to sculpt or on empty space
  to rotate. A second finger cancels the current stroke.
- Choose **Move** to reshape the selected clay. Set **Move brush size** to control how much clay
  the brush grabs. **Drag** pulls sideways, **Depth** pulls toward you on an upward
  swipe and pushes away on a downward swipe, **Elastic** gives a softer pull, and
  **Twist** turns the area as you drag left or right. Lift to apply one undoable edit.
  A second finger cancels the preview and starts view navigation. While the change
  is being applied, **Cancel** stops it.
- Tap the **×** to return to the editor with your edits. Save as usual.

#### Camera view without ARCore

Tracking and AI start off. To move the clay, choose **Settings → Place model**
and tap where you want it in the picture. It stays at that spot on the screen
as you move your phone. To keep the clay on your desk as you move, lay down
a printed page in good light.

1. Aim at the page and turn on **Settings → Camera tracking**. Hold still until it says **On**.
2. Choose **Place model**, then tap where you want the clay. Move slowly and keep the page
   in view. Pliant estimates how the page shifts, turns and tilts. If you see **Weak tracking**,
   slow down or add light. Losing the page pauses sculpting. Aim back at it or choose
   **Recenter** to start again.
3. For fine detail, choose **Freeze camera** and sculpt against a still image.
   **Resume camera** brings back live video. The camera stays on until you exit.

**Tracking & placement** in Settings offers three ways to help the clay stay put.

- **Gyro assist** uses phone motion between camera frames. Your browser may ask for permission.
- With **Printed marker** off, choose **Save spot**. This browser keeps a small greyscale image
  from when tracking started and the model's placement at the moment you save. Each save
  replaces the previous spot. Later, choose **Return to spot** and match the original view,
  screen size and phone orientation. **Forget spot** deletes the saved image and placement.
  Save your project separately.
- For a size preview, choose **Download marker**. Print at 100% and check the black square
  measures 80 mm across. Turn on **Printed marker** and show the whole card, including the
  white border. Once it tracks, **Actual size** gives an approximate preview. Pinch to
  resize freely. Use the project's dimensions for precise measurements.

To let people appear in front of the clay, turn on **AI occlusion**. It can also put a
distant person in front. With **Camera tracking** on and **Printed marker** off, objects
that move into the original view can hide the clay too. Start with a clear page.
Taps and brushes skip hidden clay.

- Under **Light & depth**, try **Contact shadows** and **Match lighting** to help the clay
  blend into the room. **Scene depth** estimates which objects are close enough to hide it.
  Raise **Near cutoff** if too much clay disappears. This estimate can lag or miss edges
  and doesn't measure distance.
- Under **Hands & performance**, turn on **Hand gestures** and close Settings. In view of
  the camera, pinch your thumb and index finger together over the clay to move the model.
  Pinch with both hands to turn or resize it. These gestures leave the sculpt itself unchanged.
  Pliant slows camera analysis automatically when the phone is busy. **Battery saver** keeps
  it at the slower rate.

**Video stays on your device.** Only **Save spot** keeps a camera image after you exit.
First use downloads about 14 MB for **AI occlusion**, up to 22 MB for **Hand gestures**
and about 42 MB for **Scene depth**. Hands and people share some files.
With browser storage available, the same build can reuse downloads offline.
If a download fails, tap the option marked **Retry** when online. Camera tracking and
touch sculpting still work.

#### Native tracked AR

Tap **Enter AR**. The model appears in front of you, ready to sculpt.
If you see **Enter Studio**, use the arrow beside it to select **Passthrough** first.
Tap the sliders beside **×** to open **Settings**. Options depend on the phone and browser.

On phones with surface detection, a **dashed ring** means Pliant is looking.
Aim at your desk and move the phone slowly. A **solid mint** ring marks a spot
you can use. With live depth, you can preview the contact shadow before you tap.
Tap the ring to place the clay and lock it to that spot, even if there’s no shadow.
Hold your phone still to let the ring settle. On supported phones, you’ll feel a short
vibration when the spot is ready and another when you place the clay.

Want to sculpt without placing the clay? Tap elsewhere, drag or open Settings
or the tool menu to dismiss the ring.

Once the clay is on your desk, use **Inspect** to try a few spots. Drag with one
finger to rotate it, pinch to resize it or slide two fingers side by side to
move it along the desk. Pliant keeps tracking the placement.
If you see **Past the table edge · Slide back**, slide the clay back over the desk. This
hint needs a clear depth reading. If tracking briefly drops, aim back at the same spot
and let the clay settle.

To lift the clay back into a floating view, choose **Settings → Recenter**.
To move to another surface, choose **Settings → Place on surface**. The clay follows
the ring so you can preview the spot. Tap anywhere in the view to confirm.
If you see **Tap to place in front**, tapping leaves the model floating.
On phones with depth sensing, Pliant can use steady depth readings to find
a flat surface while it waits for the phone’s own surface detection.

- If the ring keeps jumping to the wall, open **Surfaces & measurements → Snap to**
  and change **Automatic** to **Table or floor**.
  Choose **Wall** to mount the model upright. **Recenter** brings it back into view.
- **Fit** shrinks the preview on close surfaces. **Actual size** uses the project's
  millimetres per unit. You can still slide the clay across the desk at that size.
  Choose **Fit** to resize it with a pinch again.
- In **Surfaces & measurements**, choose **Measure distance**. Aim the ring at each
  end of a shelf and tap once at each end. You'll see the estimated straight-line distance
  to the nearest centimetre, independent of model scale. Choose **Clear measurement** to
  start again. Check tight fits with a tape measure.
- **Exploded view** separates visible parts and references for inspection. Choose a brush
  to reassemble them. Project geometry and exports stay unchanged.
- On supported phones, **Match room lighting** is on by default. The clay picks up the
  colour and direction of the light as **Waiting** changes to **On**. Studio lighting returns
  if tracking or readings drop out. In **Settings**, tap **Retry** if prompted or
  turn the effect off to compare. This only changes the AR preview.
  For room reflections, tap the cube in the editor and choose **Shading → Glossy** before
  entering AR. Place a sphere near a bright window and step sideways. Look for a soft
  highlight moving across the curve. **On + reflections** means your phone is supplying
  a room reflection. **On** by itself means the light is matched without a room reflection.
- With live depth, **Occlusion** lets nearby objects hide the clay behind them.
  It starts off when you enter AR or choose **Recenter**. It can switch on after
  surface placement if the phone has a clear depth reading. Toggle it in Settings
  to compare. Touches skip hidden clay.
  Move a book in front of the clay and watch how the clay follows the book’s edge.

**Return to a placement**

After placing the model on a surface, open **Settings → Anchors**. A phone can track the model
during this visit even if it can't remember the spot for next time.
If the phone briefly loses tracking while creating an anchor, Pliant retries up to twice.

- If **Save anchor** appears, wait for tracking to settle and tap it. Next time,
  reopen the project in the same browser and enter AR in the same room. Choose
  **Return to anchor** and aim back at the original surface while the phone finds it.
- For manual alignment, choose **Save with two marks**. Aim the ring at two fixed
  points on one flat surface, 15 cm to 10 m apart, and tap each in turn. Try two
  small pieces of tape on a desk. Next time, choose **Align to marks** and tap
  the same points in the same order.

This browser can keep one placement per method. Move, turn or resize the model
before saving the spot. Reopen the same project to restore the position, angle
and size you saved. Choose **Actual size** for room scans if you saved the
placement in **Fit**. Use **Forget anchor** or
**Forget marks** to make room for a new placement. Save the project separately.

**Scan a surface and sculpt it**

With live depth and surface placement, **Contact shadow** is on by default.
Try turning, resizing or sliding the clay. The soft shadow follows it wherever
your phone can measure the desk beneath it. If depth readings stop, the shadow
disappears until they return. Turn it off under **Settings → Depth tools** to compare.

Try a model with two feet. Look for a small shadow under each foot. If your phone can
tell the main light comes from a window on the left, look for a longer shadow to the
right. If the view slows down, Pliant briefly simplifies the shadows and occlusion.
Detail returns as the view steadies.

If surface placement is unavailable, the shadow control stays hidden. With live
depth you can still scan and use **Collision alerts** to flag possible overlap
with real objects. Alerts check part bounds, so hollow areas can give false alarms.

**Start room scan** switches to **Inspect**. Move slowly to collect up to 64,000
points, one per 4 cm cube of space. Choosing a brush, measuring, placing the model
or tapping **Recenter** pauses collection. Reopen **Depth tools** to pause, resume
or toggle **Show scan points**. Hiding the preview lets you keep collecting points.

- Choose **Convert to clay** to add a separate **Room scan** layer at **Actual size**.
  Try **Smooth** on a tabletop or **Add** to build on it. The phone adapts the brush
  size to the spacing of the scan samples. The clay forms a rough shell
  around visible surfaces. Gaps can remain where the phone couldn't see. If there
  are too few points, resume the scan and cover a wider patch. To remove the layer
  right after conversion, tap **Undo**. Save your `.form` project to keep the clay.
- **Export points (.ply)** pauses collection and downloads the original 3D positions
  in metres, without photos or colours. Both the clay and the points can reveal your
  room layout, so check what you're sharing.

Temporary points disappear when you choose **Clear scan**, leave AR or the tracking
space resets. Any clay you've already made stays in the project.

Browsers that provide only WebXR screen rays support tap selection without the toolbar.

#### Phone browser checks

With Playwright Chromium installed, run `npm run build` first. These checks use simulated
input or local images. They don't need camera access.

- Run `node scripts/xr-screen-browser-smoke.mjs` and `node scripts/tracked-ar-browser-smoke.mjs`
  for the native AR controls.
- Run `node scripts/camera-fallback-browser-smoke.mjs` for live camera tracking and occlusion.
- Run `node scripts/camera-ai-browser-smoke.mjs` for the people and scene depth workers.
  Optionally pass a local portrait JPEG path as the first argument.
- Run `node scripts/camera-hands-browser-smoke.mjs` for the hand tracker. Optionally pass
  a local JPEG path showing hands.

The worker checks cover model loading, blank frames and requests for local files.
See [camera model sources and licences](public/camera-ai/MODELS.md). The distribution
includes these notices under `camera-ai/`.

## Saves, exports and deployment

Native `.form` saves preserve editable project data. The Project Library uses browser storage, so download project files you want to keep independently of that browser profile. GLB automatically carries layer colours and paint into other 3D software, even when you export from Clay view. Choose a viewer with vertex colour support to see the paint. STL and print diagnostics support printing workflows. See the [printing guide](docs/PHASE_5_3_PRINTING.md).

To build the browser app and inspect the result locally:

```sh
npm run build
npm run preview
```

The browser build is written to `dist/` and can be served by a static web host. Use HTTPS for WebXR. The static build includes Pliant Connector controls. The bridge runs on the user's computer. The separate development bridge starts with `npm run dev:agent`.

## Print an enclosure and lid together

For a slide-on lid, open **Build → Enclosure → Print rail fit samples**. Download one 3MF and print it at 100% with the grooves facing up. Match the rail and lid by groove count. One, two and three grooves mean 0.10, 0.15 and 0.20 mm per side. Choose the best fit in the panel, review the draft, then create the enclosure or apply the changes. These short samples preserve the full rail span and taper. They test straight sliding fit only and omit the stops, retention bumps and other features.

Choose **Export… → 3MF → All visible parts**. Each visible printable part becomes a separate named mesh in one millimetre-scale file. Generated enclosure bases and lids are already marked. For other assemblies use **Assembly / Fit** to mark each printable part. Without marked parts, a visible export produces a single object.

Pliant measures the flat faces that can touch the bed and favours the outside of an enclosure when contact areas are close. Usually the base stays upright and the lid flips onto its outer face. Override the bed face for each part if the finish, supports or strength need a different orientation. Dark green shows estimated contact. These rotations and translations apply to the export only.

Choose **Check this orientation** on a part to open Manufacturing profiles with its build direction selected. Review the profile, then choose **Inspect model**. Changing the bed face can invalidate earlier bridge and overhang results. Run the check again for the new direction. The check samples the editable model and supports the six sculpture axes. Inspect angled faces and combined exports in your slicer.

The rectangular bed defaults to 256 × 256 mm. Set the usable width and depth for your printer. Pliant keeps 5 mm around the plate and 6 mm between bounding boxes. If it cannot fit the objects, hide some parts or change the orientation. It never shrinks them to fit. Check height, keep-out zones, print supports, material and the first layer in your slicer.

Choose **Download 3MF** or save to the project folder. Open the file in Bambu Studio or another 3MF slicer and review the part reports. This is a [3MF Core](https://3mf.io/wp-content/uploads/sites/55/2025/02/3MF_Core_Specification_v1.3.0.pdf) model for slicing. It contains no printer presets or toolpaths. Keep the `.form` for editing.

## Install Pliant and work offline

Installing gives you an app icon and a separate editor window. On supported desktops you also get file associations and shortcuts from the app icon. You can still edit offline, use file and folder tools, detach panels and prepare print plates in a compatible browser tab.

Open the production build over HTTPS or on localhost. Choose **Pliant → Install Pliant**. On desktop Chrome or Edge, install the app and choose Pliant under **Open With** for a `.form` file. You can make it the default in your operating system. On a Mac use **Get Info → Open with → Pliant → Change All**. File association support varies by browser and operating system.

- **Open .form…** or drop one file onto the editor to work on a project directly. The project menu shows the active filename. **Import .form** still adds a separate copy to the browser library.
- **Save to File** picks a destination for a new project. With an open file, **Cmd/Ctrl+S** and the disk button update it after permission is granted. With no file attached, both keep the existing browser-library behaviour.
- **Save As…** or **Cmd/Ctrl+Shift+S** selects a new file for future saves. If another app changes the file, choose a different destination. Browsers without file writing support offer a named download. **Save in Browser** and recovery never overwrite your disk file.
- Wait for **Ready offline** in the project menu before disconnecting. The editor, processing workers, sounds and Help are available offline. Local project files stay outside the service worker cache. Storage eviction or clearing site data can remove offline assets and browser saves. Keep portable backups.
- Pliant checks for updates automatically when you open it online or reconnect. It won’t reload a project while you’re working. See **Update ready** in the Pliant menu? Save and refresh when you’re ready. Check **Pliant → About Pliant…** for the version you’re using.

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

Serve the whole `dist/` directory including `sw.js`, `manifest.webmanifest` and `icons/`. Set `CENTRA_PAGES_BASE=/centrasculpt/` at build time when deploying to that subdirectory. The offline worker runs only in production builds so it cannot mask changes on the development server.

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
- [Pliant Connector setup](desktop/README.md)
- [Development MCP setup](docs/PHASE_7_3_LOCAL_MCP.md)
- [Quest / WebXR setup](docs/QUEST_WEBXR.md)
