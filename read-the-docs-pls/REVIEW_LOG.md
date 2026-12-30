# Field guide review log

Use this record with [the ranked backlog](BACKLOG.md) and [the editorial guide](EDITORIAL_GUIDE.md). Add a dated entry after every pass. Keep observed results separate from proposed changes.

<a id="quest-tool-palette"></a>

## 30 December 2026 · G03 · Choose two brushes on Quest

The Tool Wheel guide showed a grid and sent readers to the centre for Options. The 0.10.19 working build puts Options in the lower row. The new walkthrough pairs Clay with Smooth, then covers double-tapping for a persistent mode and tapping once for settings that stay open. Quest setup, the face tutorial, Paint and Move now point readers to the matching controls.

The diagram uses the editor’s rendered icons and badge. The owner tried the palette on Quest 3 and confirmed the lower badge placement. The guide checks cover both triggers, the order of the tools and shortcuts, A/X and all 15 artwork files. Chromium checked all 31 routes, both themes, search, keyboard and touch access, and the guide without JavaScript. The backup transfer, both hand assignments and real-world occlusion still need a full headset walkthrough.

<a id="glb-layer-colours"></a>

## 29 December 2026 · G02 · Keep Smiley’s colours in a GLB

The paint guide described layer colours as a viewing aid. The paint and export pages now explain that GLB keeps layer colours and paint automatically in Fast, Standard and High, even in Clay view. The examples show where to look for Smiley’s freckles and which layer supplies the colour inside a Boolean cut.

I checked the control labels and colour handling in the 0.10.16 working source. All 18 guide tests passed. Chromium checked 31 routes, search, keyboard navigation, both themes, accessibility and narrow layouts. The first-time reader check remains open.

## 29 December 2026 · Eyes and eyelashes

Updated the brush and export guides to 3.5 million triangles. All 18 guide checks passed. Chromium opened a 3,109,804-triangle portrait and selected a 338³ lash layer. A pointer stroke changed 11 pages and Undo restored all 11. Fast STL and painted GLB preserved the full 3.5 million triangles on Auto. A separate near-limit painted project with a hidden head copy required manual save.

## 29 December 2026 · Hair and eyebrows

Updated the sculpt and export guides for the shared 3 million triangle limit. All 18 guide checks passed. Chromium opened a 40-layer portrait at 2,595,896 triangles and Undo restored every field page after a brush stroke. The Fast STL and GLB tests reached exactly 3 million triangles on Auto. A single layer near that limit still exceeded the Move memory budget.

## 29 December 2026 · Fine facial details

Updated the brush and export guides to 2.5 million triangles. All 18 guide checks passed. A 40-layer portrait opened at 2,177,852 triangles in Chromium. A pointer stroke and Undo restored every original sample. Fast STL and GLB downloads matched the editor at the new limit.

## 29 December 2026 · Sculpting a face

The brush and layer guides now cover two rounds of **Refine a copy**, the 40 modelling slots and the shared 2 million triangle limit. Hidden copies count towards both limits. The eight attached sculpt regions remain separate.

All 18 guide checks passed. Chromium opened the 40-layer portrait and the six-layer starter. The host XR menu test reached layer 40 and restored the original after Undo. Physical headset testing remains open.

<a id="connector-app"></a>

## 29 December 2026 · G12 · Connect a desktop assistant

The local agents guide previously started with the development server. The [desktop instructions](https://pliantsculpt.com/connect/) now walk through one project and one assistant, a read-only measurement, file handling, review and switching. The developer setup keeps its own heading and describes its shared permissions.

The 0.10.3 working build passed all 17 guide checks. Chromium checked 31 guide routes, accessibility, search, both colour themes and narrow screens. The separate connector page passed the keyboard example, Undo, responsive layout and a check for unwanted network requests. The installer layout used simulated release data. These checks leave native installation and real assistant setup for the pilot.

<a id="ar-room-effects"></a>

## 27 December 2026 · G09 · Follow the light across the table

The Xiaomi 17 Ultra user confirmed that 0.9.6 showed a shadow before the tap. The new exercise explains how to check the direction of the cast shadow, look for separate shadows under feet and try reflections with Glossy. The guide also covers the two vibrations, the table edge hint, brief tracking loss and changes in detail.

All 17 guide tests passed. Chromium checked all 31 routes, accessibility, search, themes, keyboard use and narrow screens.

On a phone, try a bright window on one side of the table. Check the shadow falls away from the window, slide the clay across the edge, then bring it back. Pass a book in front of the clay and check the outline. Briefly cover the camera and aim back at the table. These hardware checks remain open.

<a id="ar-shadow-preview"></a>

## 26 December 2026 · G09 · Preview the shadow before placing the clay

In 0.9.5 (`34011bb`), the entry guide went straight from the solid mint ring to a tap. The README and `quest.html#tracked-ar` now explain when live depth can show a shadow before the tap, how to lock the clay in place even without a shadow and how to skip placement.

All 17 guide tests passed. Chromium checked 31 routes, accessibility, search, themes, keyboard use and narrow screens. On a phone, compare the preview with the placed shadow and try placing the clay without depth. The hardware checks remain open.

<a id="ar-move-on-surface"></a>

## 26 December 2026 · G09 and G11 · Move the clay along the shelf

In 0.9.4 (`15ee8c5`), a two-finger pan or pinch released the model from its surface. The README and the tracked AR exercise in `quest.html` now cover resizing and moving the clay along the same shelf, sliding at **Actual size** and saving the adjusted placement. The depth exercise explains when the phone can show the shadow.

All 17 guide tests passed. Chromium checked 31 routes, search, themes, keyboard use, accessibility and narrow screens. On a phone, check that the clay stays in place when you lift your fingers, that the shadow follows over the visible shelf and that both save methods restore the adjusted placement. These phone checks remain open.

<a id="ar-shadow-rotation"></a>

## 26 December 2026 · G09 · Keep the shadow while turning the clay

In 0.9.3 (`b46f827`), a one-finger drag released the placement and the contact shadow disappeared. The README and `quest.html#ar-depth` now explain how to rotate in place with **Inspect** and how to put the clay back after a two-finger pan or zoom.

All 17 guide tests passed. Chromium checked 31 routes, search, themes, keyboard use, accessibility and narrow screens. The phone trial is still open. Place the clay on a shelf, turn it with one finger and watch the shadow. Pan with two fingers, then choose **Place on surface** and check that the shadow returns.

<a id="ar-preview-defaults"></a>

## 26 December 2026 · G09 and G11 · Light and shadow on entry

A reader on a Xiaomi 17 Ultra reported that occlusion worked automatically and asked for the same convenience for light and shadow. The working copy based on `c8a8117` updates the README and the shelf exercise in `quest.html#ar-light` and `quest.html#ar-depth`. On supported phones, look for light from the window and a soft shadow after placement. Both sections explain what happens if readings stop and how to switch each effect off.

All 17 guide tests passed. Chromium checks covered 31 routes, search, themes, keyboard use, accessibility and narrow screens. G09 and G11 still need a phone trial to check the effects before opening Settings.

<a id="first-phone-ring"></a>

## 26 December 2026 · G09 · Spot the ring

A reader on a Xiaomi 17 Ultra saw no ring at entry and shared a photo of a striped shadow beneath a sphere on a table. In 0.9.1, looking for a surface required opening Settings. The 0.9.2 guide in `quest.html#tracked-ar` explains when to tap the ring and how to skip placement. The shelf exercise keeps the separate **Place on surface** instructions for previewing another spot. The depth section suggests checking the shadow where the clay meets the shelf.

All 17 guide tests passed. Chromium checks covered 31 routes, search, themes, keyboard use, accessibility and narrow screens. G09 stays open for a phone trial of the new ring and shadow on a real table.

<a id="first-phone-view"></a>

## 26 December 2026 · G09 and G08 · See the clay first

A reader saw 0.8.0 after the 0.9.0 release and then saw no model on entering AR in 0.9.0. The 0.9.1 guide in `quest.html` starts with the centred model and Recenter. Shelf placement and Camera view positioning are optional. The update steps in `install.html` explain when Pliant checks for a new version and how to refresh after saving.

Checked the instructions against the updated controls and launch checks. All 17 guide tests passed. Chromium checks passed across 31 routes, including search, keyboard use, accessibility and narrow layouts. G09 and G08 still need a phone trial to check what the reader sees before touching the screen.

<a id="first-phone-placement"></a>

## 26 December 2026 · G09 and G08 · The first tap

A reader using the release based on `1c2a47e` said, “I couldn't place and see it.” The previous shelf exercise sent readers to Settings before they could aim. The Pliant 0.9.0 guide starts with Enter AR and one tap when the clay follows the ring. It explains how to recognise a floating preview, recover with Recenter and try another surface. The Camera view instructions now start with positioning the clay while tracking is off.

Checked the camera prompt against the controls. All four focused phone guide tests passed. A physical trial is still needed to check that readers can see the model close to a table and tell when it’s attached.

<a id="ar-shelf-return"></a>

## 26 December 2026 · G11 · Return to the shelf

In the working copy based on `f223c1f`, the phone guide still said scans stayed out of the project. The shelf exercise in `quest.html#tracked-ar` now shows how to keep an editable shell, remove it with Undo or export the original points. It also explains how to save a spot, find it again with two marks when saved anchors are unavailable and compare the clay with the light by a window. The lighting guide links to the phone example.

Checked the instructions against the AR controls, alignment limits, room light states and scan conversion code. The three focused phone guide tests passed. G11 stays open for a physical trial across two visits with the same project.

<a id="phone-tracked-ar"></a>

## 26 December 2026 · G09 · Check a shelf in tracked AR

The tabletop example in `quest.html#tracked-ar` stopped at placement. The working copy based on `f223c1f` also offers wall placement, two-point measurements and a temporary scan. The revised example walks through a shelf fit, a ring that lands on the wrong surface, an approximate overlap alert and exporting a point cloud before leaving AR. The README and What’s New point to the same controls.

Checked the labels against the tracked AR and depth panels, the limits against the room sampler and the export units against the PLY writer. All 14 guide tests and 21 quick tests passed. The new source check covers the labels, scan limits, units and loss of temporary points. G09 remains open for a physical trial of Pliant and a check of a downloaded file.

<a id="phone-camera"></a>

## 26 December 2026 · G08 · Try a phone camera

The previous phone instructions said the clay always stayed fixed to the screen. In the working copy based on `f223c1f`, the camera starts this way and Settings offers tracking. The home page and the Quest and phone guide now lead to a book-cover exercise. It explains how to recover tracking, return to a saved view, try a printed square, freeze the picture and stop the camera. The installation guide flags optional downloads before going offline.

Checked the instructions against the phone entry, touch controls, camera settings, saved spot and marker source. The guide build indexed 31 pages. All 13 guide tests passed, including the check for camera control labels, printed size and exit instructions. A physical phone, printed scale and reader comprehension remain unverified. G08 stays open for that trial.

## 21 December 2026 · Pliant field guide

The desktop tour now points out the two blobs that open the project menu. All four tutorials and the installation steps use the name shown in the editor. The `install` walkthrough captured the workspace, project menu and offline status together from `editor-OY9NLnlD` at 2× scale.

All 11 guide tests passed. In Chromium, the mark followed the pointer, settled back and opened the guide home page from a nested path. Search results stayed under that path. The mark also appeared with JavaScript disabled. The 31 routes passed the automated accessibility checks and layout checks at 1440, 390 and 320 px. Each page has a matching title and oEmbed response in the build. Live social previews and operating-system installation prompts still depend on the deployment and device.

<a id="offline-slices"></a>

## 21 December 2026 · Holder and FORM in Bambu Studio · G04 and G10 closed

**G10 · Reproduce.** On macOS 27.0.1 with Bambu Studio 02.08.02.61, both upright tutorial meshes stalled during command-line export despite a separate `--datadir`. Debug logs reached “Slicing process finished” and “glfwInit Success”. Samples of both processes showed AppKit waiting in `promptToIgnorePersistentStateWithCrashHistory:` and `NSAlert runModal` while GLFW opened a window. The case 3MF also stalled on a repeat run.

**Fix.** Run `node read-the-docs-pls/capture.mjs --check-slices` after the app build. Each slicer gets a temporary home and preferences with session restoration disabled. Rotating the STL copy before import and placing its lowest vertex at bed height avoids the separate empty-layer error from command-line rotation. The original .form and STL stay unchanged.

**Verification.** Desktop Chromium, `editor-CryR2IAa`, Standard 1:1 Unified Boolean meshes. Sliced locally with automatic orientation off, arrangement on, 0.4 mm nozzle, 0.2 mm layers, Arachne and supports off. Both jobs returned success with no plate warnings. These are toolpath checks with the CLI defaults and no printer preset. No upload or physical print.

- **Holder, step 5.** The 27 mm stand had 135 layers. A line across the centre of the outer wall paths at 6 mm crossed only the outside edges. At 6.2, 22 and 27 mm it also crossed three pairs of pocket edges centred about 24 mm apart.
- **G04 · FORM, step 6.** The 17 mm base had 85 layers. At 9.6 mm the toolpaths returned to the front wall inside both openings with raised strokes on either side. The lower strokes crossed the centres of the O at 6.8 mm and the R at 8.6 mm. At 10.4 mm both had top strokes. The 0.3 mm overlap comes from the editable design. The fused STL had one connected surface, and slicing preserved the lettering. A merged toolpath cannot measure the original overlap or prove bond strength. Neither opening needed a larger font in this example.

<a id="first-layers"></a>

## 21 December 2026 · From the model to the first layer · G01, G04

The case now takes readers through 3MF, a reversible lid flip, the separate STL option and a slicer preview. Linked the export reference back to the experiment. The holder and FORM lessons now give upright heights and a feature to watch for as the layers build up.

**Plate.** In a fresh desktop Chromium profile on `editor-CryR2IAa`, the practice case gave 729.7 mm² of estimated bed contact for the base. Case Lid went from 712.6 to 185.9 mm² with Opposite of automatic and back to 712.6 on Auto. Both reports warned about sampling and clearance. Downloaded Case.3mf with the lid exterior down. The plate walkthrough now repeats the flip, checks both readings and downloads the restored plate.

**G01.** Repeated the case walkthrough, including Check fit, Undo after moving the lid, and the two Standard 1:1 STL downloads. Check fit still flagged possible overlap at 1.19 mm spacing. The STL meshes are centred independently. Align X and Z and match the base rim at Y 8.5 mm to the underside of the lid plate at local Y 0.5 mm. Intersect the triangles 2 mm below those planes. At Z 0, the opening ran from X −12 to 12 and the lip from −11.7 to 11.7 mm. At X 0 the corresponding Z limits were ±10 and ±9.7 mm. That gives 0.3 mm per side at these sections. The contours varied near the rim at 0.1 mm below the seat. Check the transition and rounded corners separately.

**Offline slice.** Bambu Studio 02.08.02.61, command-line defaults, 0.4 mm nozzle, 0.2 mm layers, Arachne, supports off, no automatic orientation or arrangement. The practice 3MF produced two objects with heights of 17 and 7 mm. The toolpaths had one outer contour per part at 0.2 mm and inner and outer contours for both at 3.4 mm. These are preview checks. No printer preset was selected and nothing was sent to a printer. G01 still needs a corner check and a physical fit sample.

**G04 and holder.** Repeated the Standard Unified Boolean downloads. The holder measured 110 × 27 × 50 mm. FORM at Middle · 384 MiB measured 30 × 17 × 26.9 mm with one connected surface and zero open edges. The command-line STL rotation left empty layers under the models. Attempts to slice upright copies timed out. In a slicer, place each underside flat on the bed. Check for a 27 mm holder and a 17 mm labelled base before slicing. Confirm the pocket floors around 6 mm and inspect the O and R at the wall. See the [subsequent successful slices](#offline-slices).

<a id="box-fields"></a>

## 20 December 2026 · Box dimensions after hiding Base · G08 closed

**Reproduce.** In the holder tutorial, start an empty 64³ project. Choose Build, hide Base, then open Primitives → Create new → Box. In desktop Chromium on `editor-BdEZXC25`, the three inputs were enabled but their fieldset occupied zero width and height. Showing Base again after opening Box didn’t restore the fields. Opening Box first worked.

**Fix and verification.** The editor now updates the dimension fields when Primitives is open. On `editor-B7HE-lvr`, `npm run test:studio:browser` entered all three values, closed and reopened the panel and created a 90 × 20 × 40 mm body with Base still hidden in both orders. The full holder walkthrough hid Base first and exported a 110 × 27 × 50 mm STL. The lesson and capture no longer need the workaround.

<a id="brush-size-tip"></a>

## 20 December 2026 · Brush size advances the fourth tip from either slider · G09 closed

**Where and how.** Desktop Chromium, `editor-B7HE-lvr`, smiling face tutorial, step 4. In a fresh starter sphere project, add eyes, subtract a smile and smooth one edge. At “Adjust Brush size”, click the brush name at the bottom right, then use Left Arrow on Brush size.

**Expected and observed.** A size change should advance to the orbit tip. The brush diameter changed to 43.2 mm while Getting started still read 4 / 8. The sidebar slider then advanced to step 5. The walkthrough can finish and reopen Smiley.

**Fix and verification.** On desktop Chromium with build `editor-CryR2IAa`, the canvas control now reports a change in brush radius to the guide. The workspace test used the keyboard and pointer on both sliders. A resize at tip 4 advanced to the orbit tip once. Opening settings and changing Strength left tip 4 in place.

Removed the second resize from the Smiley lesson and capture. Moved the side view to step 5 because an earlier orbit already counts as inspection. The walkthrough completed all eight tips using the canvas slider, downloaded Smiley.form and reopened the saved face. The ten static guide tests and browser checks on all 31 routes passed.

<a id="canvas-projects"></a>

## 20 December 2026 · Four projects with room to play · G02, G08

The desktop guide now shows where to change tools, how to get back from Smooth or Paint and which Boolean control to use. The project cards and lessons give each model a use and a small experiment. The brush, paint, stamp, primitive, precision, snapping, Boolean, layer, assembly, reference, text, lighting and FAQ pages give examples beside the decisions. Checked the two position panels in source. The layer panel uses world millimetres even when Measure & precision uses another unit.

Ran the four desktop walkthroughs in disposable Chromium sessions on production build `editor-BdEZXC25`. Captured the canvas menu, brush settings, the widened pocket and current controls. Verified these results.

- Smiley completed all eight tips, downloaded and reopened with fresh Undo history. On this build the brush readout adjusted size, but the sidebar slider was needed to advance the size tip. See the [G09 fix](#brush-size-tip).
- Opening Primitives after hiding the empty Base left the first box fields invisible in two Chromium builds. Opening Box before hiding Base worked. The holder STL measured 110 × 27 × 50 mm. Showing Centre slot, changing its width from 8 to 12 mm and hiding it again widened only the middle opening.
- The case still reported possible overlap at 1.19 mm spacing. The base and lid STL files measured 30 × 17 × 26 and 30 × 7 × 26 mm in XYZ. G01 still needs a physical fit check.
- Hide lid changed to Show lid. FORM and Key shadows survived reopening. The labelled STL measured 30 × 17 × 26.9 mm with one connected surface and no open edges. The sample cap warning remains relevant to G04. At the same settings, LOOT was 15.85 mm wide and BITS was 12.67 mm wide in the editor.

All ten static guide tests and all 31 browser routes passed. The preview harness passed 235 assertions including searches for Brush paused and Hide lid. Checked the nested tutorial links at 1366, 390 and 320 px, the new images at narrow width and the brush controls at full size. G02 remains open for a new reader. See the [G08 fix](#box-fields) for the original holder issue. No headset, slicer, printer or first-time reader was involved in this pass.

<a id="grip-decisions"></a>

## 20 December 2026 · Choosing a tool for a reason · G02

The instructions named the controls but left readers to work out when to use them. Linked a grip example from home to Choose how to build, folder versions, the enclosure overlay, wall inspection and the 3MF plate. The installation, desktop, Quest, recovery, component, layer and agent pages now explain which decision each feature helps with. The editorial guide asks writers to identify the reason before the step.

Checked the grip links on a nested site at 1366, 390 and 320 px. The fixed header covered two paragraph targets. Added space above those destinations and checked the heading positions again at all three widths. Browser checks also open the recovery, grip and version links without JavaScript. All 31 pages passed, as did offline Help and the 233 preview assertions. The component walkthrough verified board constraints, release, refits and correction review. G02 remains open for a first-time reader to explain their choices in their own words.

<a id="case-inspection"></a>

## 20 December 2026 · Inspecting the practice case · G01

The case tutorial warned about overlap without showing readers how to investigate. Added `inspection.html` under Make parts and linked it from the tutorial, assemblies, export, FAQ and Tool Wheel. Updated the board constraints, optional correction review, layer descriptions, agent inspections, glossary and recovery steps.

In desktop Chromium on build `editor-BdEZXC25`, the practice case at Z 50% returned 392 samples and zero overlap samples. Its 0.682 mm spacing exceeds the planned 0.3 mm per-side gap. The manufacturing report compared the 0.3 mm side clearance with the example FDM minimum of 0.35 mm and resin minimum of 0.08 mm. Both profiles left bridges and overhangs unresolved. The inspection left the Undo count unchanged. G01 stays open for exported mesh sections and a physical fit test. No hardware or headset tests were performed.

The separate USB housing checks exercised wall probes, sampling, clearance, correction preview, dismissal, application and Undo. The manufacturing check covered profile JSON, calibration and validation. In an isolated browser profile the recovery walkthrough reloaded after a stroke, cancelled the first restore, confirmed the second, checked fresh Undo history and downloaded Smiley.form.

Captured the section controls, profile comparison and recovery controls. Checked the rendered desktop guide and narrow screenshots. All 31 pages passed the browser checks and all ten static guide tests passed. The preview harness passed 233 assertions, including Pagefind and nested paths. Offline Help loaded with the updated guide.

<a id="installation-checks"></a>

## 20 December 2026 · Installation and offline Help · G07

Installation was buried in Projects. The FAQ described the standalone guide even for readers who opened Help inside the offline editor. Added a Start here page at `install.html`, linked it from home and the FAQ, and updated desktop, projects, Quest, assemblies, enclosures, the case tutorial and export. The guide separates desktop integration from browser features and walks through folder versions, a two-way transfer and the different steps for Bambu Studio and printer uploads.

In desktop Chromium, build `editor-Diq4uIbz` showed Ready offline alongside Install Centra Sculpt before installation. The practice case produced Base upright and Lid exterior down with two warnings per part. Captured the menu, offline status and bed face controls. Checked the desktop and narrow layouts in light and dark themes. All 30 pages passed the automated layout and accessibility checks, the guide passed ten static tests and the preview harness passed 225 assertions including nested search. With the network disabled, the production editor reopened Help, the installation article and its screenshot. Searching for Moonraker opened the export guide and loaded its plate image.

The manifest and editor source confirm the shortcuts, file types, save destinations and device commands. Chromium used simulated launch and file picker events. G07 remains open for native installer and file manager checks. This pass didn’t test a physical headset, printer or fit.

## 20 December 2026 · Fluid Interface · G02

Updated Find your way on desktop and captured the workspace from build `editor-D65oLwTf`. In Chromium, clicking Add’s caption opened the brush list. Selecting Subtract updated the sidebar and the readout. The keyboard changed brush size from the readout and Escape returned focus. Touch checks used emulation. The new-reader check remains open.

## 20 December 2026 · Multi-part print plates

Documented 3MF export, face selection, plate size and slicer review. An offline Chromium test kept the source project byte-identical while exporting and changing the lid pose. Bambu Studio's command-line import and STL export retained both objects, the gap and bed contact with automatic arranging and orientation disabled. The fixture carried dimensional warnings. No physical print was tested.

## 20 December 2026 · PWA project folders and devices

Added folder saves, independent version copies, recent files, browser storage controls, detachable panels, Quest handoff and upload of sliced files. Chromium verified version retention and an offline reopen with browser-private file handles, live detached controls and a two-way WebRTC transfer. Printer responses were simulated. A physical headset, second display and printer remain unverified.

## 20 December 2026 · Desktop files and offline use

Updated the project guide with installation, file associations, drag and drop, Save to File, Save As, browser saves and offline access. Verified the subdirectory production build with Chromium, browser-private file handles and simulated picker and launch events. The offline run reopened the editor, saved a stroke and loaded Help. System installation and Finder or Explorer associations still need manual verification.

## 20 December 2026 · Surface overlays and STL conversion

Updated Layers, Enclosures, References and Export with the surface picker, reversible brush effects, conversion settings and printable output. Aligned the project capacity text with the 25 modelling slots and eight sculpt regions. The desktop browser smoke imports and converts a box, places a recess and reopens the downloaded project. Controller input was simulated. Physical headset use and printed fit remain unverified.

## 19 December 2026 · Voice and measurements · G02

**Feedback.** Use the words you’d say to someone sitting beside you. Skip unnecessary decimal places and leave room for the occasional joke.

**What changed.** Updated [the editorial guide](EDITORIAL_GUIDE.md), all four tutorials and the enclosure, assembly, text and FAQ pages. Smiley can look a little sceptical. Fit warnings still say what to check. The lettering lesson gives a rough width and shows how to recognise a good join. The detailed measurements from the first pass are still below.

**What we checked.** Compared the instructions with the existing screenshots and capture steps. The remaining decimals in tutorial instructions are values to enter for clearance, letter spacing, depth and position. The capture script still checks the actual mesh dimensions. No screenshots or project settings changed. All nine guide tests, the 29-page browser check and 1,955 repository tests passed. Verified the updated wording in both the standalone guide and the combined app build (editor-DkXawk3V.js).

**What to try next.** G02 stays open. Watch a first-time reader reach the lettering step. Can they tell which numbers to enter and which are just a quick check? Do they know where to look when the word first disappears inside the case?

## 19 December 2026 · First desktop pass

**Scope.** Reviewed the content and navigation of all 29 public routes. Reworked four projects for a first-time desktop reader. Preserved the public filenames, same-site Help path, optional agent example and static search. The [November audit](SOURCE_AUDIT.md) documents the earlier version.

**Evidence.** Desktop captures use the local production editor bundle `editor-hHGhsDLI.js` at 1366 × 850 CSS pixels and device scale 2. For timestamps and crops see [the manifest](screenshots/manifest.json). The browser runs use disposable projects. Supporting reference topics were checked against editor source. No user study, physical headset session, slicer inspection or physical print was performed. Lesson durations are estimates.

### Page-by-page review

The route column omits the common `.html` suffix. File references below are in `src/` unless otherwise stated.

| Route | What could slow a reader down | Change and evidence |
| --- | --- | --- |
| index | A new visitor needed a way to pick a project by outcome. | Four result cards link directly to independent starts. Titles and descriptions come from the tutorial records. |
| quick-start | The pebble exercise disagreed with the editor’s face prompts. | Followed the eight steps in `sculpt-guide.ts`. Made the eyes and smile, tried Undo and Redo, saved, downloaded and reopened Smiley. |
| desktop | Controls change between Sculpt and Build. | Added the single orientation view, Build shortcuts, menu, tips and save path. Checked `sculpt-workspace.ts` and `ui.ts`. |
| quest | Setup mixed developer networking with controller use and used old entry labels. | Put Studio, Passthrough and hand choice first. Moved local USB and HTTPS setup below the roles. Checked `xr-experience.ts` and `xr-support-shortcuts.ts`. G03 remains open. |
| tool-wheel | The diagram can look like a headset screenshot. | Explained grid versus wheel and how to choose with the two hands. Retained all nine tools from `editor-tool-state.ts`. |
| brushes | A first stroke lacked a starting point and plain-language effects. | Added the basic tools, hardness, measured diameter and the sparse starting grid. Checked `clay-volume.ts` and the face exercise. |
| move-tube-stamp | Pulling clay could be confused with moving the layer. | Distinguished the two actions and clarified saved stamp use. Checked `xr-world-menu.ts` and `personal-shape-ui.ts`. |
| primitives | A draft and a created source expose different fields. | Separated draft placement from exact Position after creation. Added shape choices and the text link. Checked `primitive-ui.ts` and the box exercise. |
| precision | Physical fields and model coordinates could be mistaken for each other. | Showed the unit selector with the measured Body and kept the calibration example. Checked `precision-ui.ts`. |
| layers | The old 16-layer limit was stale. | Corrected to 24 modelling layers plus eight sculpt regions per `project-format.ts`. Illustrated the selected row and Surface View. |
| booleans-arrays | The intended target and cutter were unclear. | Showed the source list and repetition controls. Checked the order against the holder and `boolean-ui.ts`. |
| surface-snap | The reader needed a starting selection. | Put selection before the target settings and added the Move shortcut to the foot example. Checked `surface-snapping.ts`. |
| holder | The proposal assumed agent setup. | Made the desktop path primary and retained the schema-checked proposal as optional. Entered five boxes and measured the downloaded STL. |
| enclosures | Manual preview instructions obscured the live default. A wall diagram appeared twice. | Showed the measured controls and the difference between Refresh and Preview changes. Replaced both copies with one wall-axis table. Checked `enclosure-ui.ts` and `enclosure-features.ts`. |
| enclosure-tutorial | The reader could mistake an example gap for proof of fit. | Built, checked, moved and reseated the lid. Captured the actual warning and measured both downloads. See G01. |
| assemblies | A sampled result could be misread as a clearance measurement. | Showed where to start Check fit and how to compare resolution with the intended gap. Checked `assembly-ui.ts` and the case report. |
| projects | The menu names and library actions had changed. | Matched the disk, thumbnail and Import .form. Distinguished My Shapes backups from project backups. Checked `project-library-ui.ts` and `personal-shape-ui.ts`. See G05. |
| references | A reader might look in the wrong panel or assume imported STL scale. | Added Build → Components and separated picture import from component placement. Retained the physical calibration check. |
| paint | The basic brush list hides Paint and Mask. | Added More brushes and an expanded list crop. Distinguished protection, viewport colours and exported paint. |
| export | The owning printable part changes which STL is prepared. | Documented marked parts, single-mesh export and Extra info. Checked `main.ts`, `export-dialog.ts` and prepared downloads. |
| agents | Agent setup could appear mandatory. | Made setup optional, added a backup step and preserved approval boundaries and the executable schema example in the holder. |
| agent-troubleshooting | A timeout can tempt a reader to repeat a write. | Put history and revision inspection first. Kept the diagnostic table and linked back to setup. |
| faq | Roadmap text contradicted the current clay default. | Replaced dated status with symptom-based help, sparse vs dense choices from `clay-volume.ts` and links to recovery, fit and backup. |
| choose-tools | The table did not connect choices to practice. | Linked each project outcome and clarified reusing a shape as a stamp or independent copy. |
| glossary | Several definitions required knowing another modelling term. | Explained sparse clay, Bake, operations, repeats and printable parts in terms of their effect. |
| all-guides | A hand-maintained list could miss late additions. | Generated a grouped index of the other 28 routes in `pages.mjs` and checked coverage. |
| text | Alignment spelling, creation labels and placement timing matter. | Matched Center and Create Text · FORM. Explained why position comes after creation and removed stale file version advice. |
| lighting | An obsolete Inspection shadow switch sent readers to a missing control. | Matched the Key checkbox and distinguished temporary inspection from saved lighting. Checked `lighting-ui.ts` and `light-rig.ts`. |
| labelled-enclosure | The old walkthrough depended on prior knowledge of a case and lacked pictures. | Gave the case its own starting measurements, a centred word, explicit wall overlap, shadows and export checks. See G04. |

### What to carry forward

- A matching field label is insufficient if a step requires a specific mode, layer or open panel. Show that state in the preceding sentence.
- The first disk capture caught a recovery checkpoint. Capture the completed status and verify it again after the shot. A project thumbnail opens the project while its name opens details.
- Read dimensions in the order shown. The housing panel uses width, depth, height. An XYZ export reports width, height, depth.
- The practice holder measured **110 × 27 × 50 mm**. The separate base and lid measured **30 × 17 × 26 mm** and **30 × 7 × 26 mm** in XYZ. The case check flagged overlap at 1.19 mm resolution. Physical clearance remains unresolved.
- The face changed with the duration of the brush stroke. A fast replay left a faint smile. The script now sweeps a timed arc, and the lesson gives a two-second cue and a way to deepen the groove.
- The first lettering preview ran slowly in software rendering. The final run used a hardware-capable browser and 128³ Balanced preview. The separate 192³ Standard STL still needed about 329 MiB to encode. Low left 216 MiB available. Middle · 384 MiB succeeded. Include memory settings in reproducible export steps.
- Reopening Label preserved FORM and Key shadows. The downloaded STL measured **30 × 17 × 26.9 mm** with one connected surface, 0 open edges and a 0.1604 mm sample interval. The report warned that the grid hit its cap. It does not test self-intersections or minimum wall thickness. See G04.

### Verification

All four UI walkthroughs ran in disposable desktop browser sessions. Replaced the 17 previous screenshots and added 21, for 31 controls or panel crops, six model views and one overview. Reviewed the crops and rendered examples. The static checks cover routes, links, fragments, search assets, executable proposal schema, tutorial starts and PNG metadata. The browser checks cover the 29 pages, axe, search, themes, touch, keyboard, image zoom, focus return and 390/320 px layouts. The preview harness includes a nested deployment path.

All nine static tests passed. The browser suite reported zero axe violations in the tested states. The preview harness passed 217 assertions, including nested search. The repository quick run passed 21 tests and the full check passed 1,955 tests. Biome reported broken symlinks in existing work directories and the production build emitted dependency and bundle-size warnings. After adding the final STL observations, reran the guide checks and verified all 29 pages and 38 PNGs against the combined output.

The editor source continued changing during this pass. The final combined build used `editor-DkXawk3V.js` after changes in `deformation-reconstruction.ts` and `independent-layers.ts`. The captured bundle ID remains in each original record. Verify any changed controls against the next release.

### Next pass

Start with [G01 and G02](BACKLOG.md). Log the design, measured result and reader feedback separately.

## Entry template

Copy for the next update and replace the prompts.

- **Date, backlog ID and routes** — Which task did you choose, and why?
- **Observation** — Which step stopped the reader? What did the editor show?
- **Evidence** — Which build, device, capture or source supports that observation?
- **Change** — Which instruction, image or navigation choice changed?
- **Verification** — What did the repeat attempt show? Which checks passed or remain open?
- **Lesson and next priority** — What should the next pass repeat, avoid or investigate? Update the linked backlog.
