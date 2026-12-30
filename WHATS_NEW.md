### Pliant 0.10.19 · 30 December 2026

- In VR practice, a short animated arrow points to the control to use. Instructions name the left or right hand based on your Tool hand setting.
- Hold the trigger longer to make a taller eye. For the smile, hold the Support trigger to use Subtract without opening the Tool wheel. Hold the Support stick up to open the wheel for Smooth.

### Pliant 0.10.18 · 30 December 2026

- The Support arrows appear while you choose your Tool hand and stay on the Support controller during practice.
- To practise Smooth, hold the Support stick up, point at Smooth on the wheel and press the Tool trigger. Release the stick to brush the clay.

### Pliant 0.10.17 · 30 December 2026

- Pick which hand sculpts the first time you enter VR after this update. The other hand turns the clay. Your browser remembers the choice, and you can still swap hands.
- Tap the floating question mark to make a face on a practice sphere. Try smoothing, brush size and Undo, then keep the face in your Library or return to your project without saving it.
- Start the tutorial again from World → Preferences. Physical Quest testing is pending.

### Pliant 0.10.16 · 29 December 2026

- GLB exports now keep each layer’s colour and paint automatically, even when you’re sculpting in Clay view.
- Sculpt up to 3.5 million triangles across 40 layers. Hidden layers count too. Projects above 3 million triangles need this version or later.
- Fast STL and GLB can export the full count when memory allows. Leave export memory on Auto for large projects.

### Pliant 0.10.15 · 29 December 2026

- Sculpt up to 3 million triangles across 40 layers. Projects above 2.5 million triangles require this version or later.
- Fast STL and GLB export now use the size of the actual source buffers to choose a memory tier. Leave memory on Auto when exporting large models.

### Pliant 0.10.14 · 29 December 2026

- Sculpt up to 2.5 million triangles across 40 layers. Hidden layers still count. Projects above 2 million triangles need this version or later.
- Fast export accepts the same triangle count for STL and GLB when memory allows. Leave memory on Auto for large models.

### Pliant 0.10.13 · 29 December 2026

- Sculpt across 40 layers with a shared limit of 2 million triangles. Fast GLB and STL export can use the same triangle count when memory allows. Older versions may refuse larger projects.
- Use Refine a copy twice on a 64³ head to reach 253³ for eyelids, nostrils and lips. Each step hides the original and keeps it available for Undo. On desktop, open Sculpt → Resolution & detail. In VR, open Layers → More → Increase Res.

### Pliant 0.10.12 · 29 December 2026

- Smaller Connector downloads for Mac, Windows and Linux keep the offline editor, camera tools and remembered Codex pairing. Restart your assistant after upgrading. Claude Desktop users should reinstall the extension.

### Pliant 0.10.11 · 29 December 2026

- On the website, you can remember pairing for Codex. After the first match, ask Codex to connect to your open project. Choose whether to remember editing separately.

### Pliant 0.10.10 · 29 December 2026

- Broad Clay reuses more of the work needed to read, shape and update a row of samples when a stroke begins.

### Pliant 0.10.9 · 29 December 2026

- Broad Clay uses fewer allocations for Undo at first contact. In VR, untouched parts of a combined mesh can stay on the GPU as you start sculpting.

### Pliant 0.10.8 · 29 December 2026

- Broad Clay Add and Subtract now skip unchanged runs of samples and share surface updates along each row. In VR, large unpainted sparse layers can combine stable chunks while idle to reduce draw calls.

### Pliant 0.10.7 · 29 December 2026

- Releasing a broad Clay stroke on a large sparse sculpture takes less work. The editor packs Undo history by row and can finish the last few surface chunks in the same frame when time allows.

### Pliant 0.10.6 · 29 December 2026

- Broad Clay strokes on large sparse sculptures now do less work on repeat contacts and when adding or removing surface chunks as you sculpt.

### Pliant 0.10.5 · 29 December 2026

- Broad free-space Clay now batches edits as you start moving the brush on large sparse sculptures. Add and Subtract share the same path through the first few samples.

### Pliant 0.10.4 · 29 December 2026

- Broad free-space Clay strokes on large sparse sculptures now record the first brush contact in rows to reduce the pause when you press the trigger.

### Pliant 0.10.3 · 29 December 2026

- Broad Add and Subtract strokes in free space take less time to apply on large sparse sculptures. Brush shape, surface detail and Undo stay the same.

### Pliant 0.10.2 · 29 December 2026

- If you have Pliant Connector installed, choose **Pliant → Connect assistant…** to pair this tab. Access starts read-only. Turn on **Allow editing** for direct changes, or select **Review before applying** first.
- On large sparse sculptures the surface now catches up faster during broad Clay strokes. When older changes are still waiting, Pliant also gives the area under your brush a turn as time allows.

### Pliant 0.10.1 · 29 December 2026

- Broad Add and Subtract strokes now take less work in free space on large sparse sculptures. Your brush shape, detail and Undo history stay the same.
- Fast Move is on by default. After you release a pull, Pliant spends less time waiting between steps as it rebuilds the surface.

### Pliant 0.10.0 · 27 December 2026

- This maintenance update keeps your existing .form files, export settings and controls. We’ve simplified how Pliant opens projects, restores drafts and prepares downloads.
- Phone camera and AR views now share the same calculation for fitting a sculpture on screen. Actual size still uses your physical measurements.
- Fixed a cleanup issue after undoing a cut and a duplicate. Starting a new edit now releases each discarded material once.

### Pliant 0.9.8 · 27 December 2026

- Try a glossy sphere by a window. In AR Settings, Match room lighting says On + reflections when your phone supplies a room reflection.
- If AR closes unexpectedly, Pliant brings you back to the editor. You can save your work while 3D graphics recover.
- If you see Try again at startup, close other camera apps or games and tap it. Keep this tab open.
- A green dot beside Pliant means there’s news. Open What’s New in the Pliant menu to catch up.

### Pliant 0.9.7 · 27 December 2026

- Aim at a table. The ring steadies as you hold still. On supported phones, a short vibration tells you when a spot is ready and another confirms your tap.
- Try a model with two feet. With live depth, each foot can cast its own soft shadow. With a light source to one side, look for a longer shadow on the other side.
- Choose Glossy before entering AR to see room reflections where available. Move your hand in front of the clay to try the smoother occlusion edges.
- Slide two fingers towards the edge of a desk. Pliant can warn you when it detects a drop. If tracking briefly cuts out, aim back at the same spot to let the model settle again.
- Pliant eases back on shadow and depth effects if the view slows down, then restores detail when it runs smoothly again.

### Pliant 0.9.6 · 26 December 2026

- When the first ring turns solid mint, look for a soft shadow under the clay. It previews where the model will sit if your phone can measure the surface.
- Tap the ring to lock the model in place, or drag to keep inspecting it. You can still place the model without a shadow.

### Pliant 0.9.5 · 26 December 2026

- Place the clay on your table, then pinch to resize it or slide two fingers to move it. The clay stays on the same surface, and the shadow follows wherever your phone can measure the table beneath it.
- In Actual size you can slide the model while keeping its scale. Choose Fit to resize it again, or Recenter to bring it back in front of you.

### Pliant 0.9.4 · 26 December 2026

- After placing the clay in AR, drag with one finger in Inspect to turn it on the spot. With live depth, the contact shadow stays on the surface as you turn.
- A two-finger pan or pinch frees the model. Choose Settings → Place on surface to set it down again.

### Pliant 0.9.3 · 26 December 2026

- Enter AR on a supported phone and the clay automatically picks up the light in your room. Place it on a desk to see a soft contact shadow when depth readings are available.
- To switch either effect off for this session, open Settings → Match room lighting or Settings → Depth tools → Contact shadow.

### Pliant 0.9.2 · 26 December 2026

- Enter AR and aim at your desk. A dashed ring means Pliant is looking for a surface. When it turns solid mint, tap the ring to place the clay. Tap elsewhere to keep sculpting.
- Depth readings can help Pliant spot a flat surface sooner. If tracking briefly drops while your phone sets an anchor, Pliant tries again.
- Contact shadows have softer edges. After placing the clay, try Settings → Depth tools → Contact shadow.

### Pliant 0.9.1 · 26 December 2026

- Enter AR or choose Use camera to see your model straight away. You can start sculpting without placing it first. Lost sight of the clay? Choose Settings → Recenter.
- Want it on your desk? Choose Settings → Place on surface in tracked AR. In Camera view, choose Settings → Place model and tap where you want it.
- Pliant checks for updates when you open it online. You can keep working offline, and an update won’t interrupt an open project.

### Pliant 0.9.0 · 26 December 2026

- Tap Enter AR and aim at your desk. On phones with surface detection, placement starts automatically. When the clay follows the ring, tap anywhere in the view to place it there.
- No ring yet? Tap to place in front for a floating preview. Try Settings → Place on surface to find a new spot, or Recenter to bring the model back into view.
- Fit shrinks the preview on close surfaces. Occlusion pauses while you aim so you can see what you’re placing.
- In AR options → Use camera, tap where you want the clay. Tracking stays off until you turn it on.

### Sculpting on a phone · 26 December 2026

- Drag on clay to sculpt or on empty space to rotate. Pinch to zoom, slide two fingers to pan and tap with two fingers to undo.
- Open the arrow beside Fit all and choose Full screen to sculpt without a camera. Tap or drag the tool wheel to choose a brush. Open Settings for size, strength and paint colour.
- Without native AR, choose AR options → Use camera. Aim at a printed page, turn on Camera tracking in Settings and choose Place model. Tap where you want the clay. Try Gyro assist as you tilt the phone.
- For detail work, Freeze camera holds the background still while you sculpt. Choose Resume camera to go live again. Exit stops the camera.
- Under Tracking & placement, Save spot keeps a small greyscale image from when tracking started and your current placement in this browser. Choose Return to spot to line it up again or Forget spot to delete it.
- For an approximate size preview, print the marker at 100%, check the black square measures 80 mm and turn on Printed marker. Choose Actual size once the marker is in view.
- AI occlusion lets people hide the clay. In Light & depth, try Scene depth for nearby objects, or add Contact shadows and Match lighting. Raise Near cutoff if too much clay disappears. Video stays on your phone.
- In Hands & performance, turn on Hand gestures and close Settings. Pinch in the air over the clay to move it, or pinch with both hands to turn and resize it. Battery saver slows camera analysis.
- When a compact phone supports both modes, Enter AR comes first. Use the arrow to switch to Studio. Open Settings in AR for Actual size, Fit or Exploded view.
- Try Place on surface on a table, floor or wall. Under Surfaces & measurements, choose where the ring snaps or tap Measure distance to estimate a gap between two spots.
- After placing the model, try Settings → Anchors → Save anchor where available. Next time you're in the same room, choose Return to anchor. Save your project separately.
- For manual alignment, choose Save with two marks and tap two fixed spots on one flat surface at least 15 cm apart. Next time, choose Align to marks and tap them in the same order.
- In tracked AR, turn on Match room lighting where available. The clay picks up the colour and direction of light in the room. Studio lighting returns if tracking drops out.
- With live depth, nearby objects can hide clay. Open Depth tools for a contact shadow or a warning when a real object may overlap your model.
- In Depth tools, choose Start room scan and move slowly over a tabletop. Convert to clay adds an editable Room scan layer at actual size. Sculpt on the rough shell or tap Undo to remove it.
- Choose Export points (.ply) to keep the original points in metres. Leaving AR or a tracking space reset clears the points. Your new clay stays in the project.
- Choose Keep drafts and continue to leave recovery copies in this browser and start fresh. Discard individual checkpoints when you no longer need them.
- Choose Sculpt Pip on the About page to start with the Wonky horn selected. The first sculpt lesson now waits for two separate bumps.
- In a slide-on lid draft, open Print rail fit samples to download three labelled rail and lid pairs together as a 3MF plate.
- Use the orientation of a part on a 3MF plate to set the direction for a manufacturing check. Recheck after changing the face on the bed.
- When Quest pairing is unavailable, download or open a .form copy. On supported devices you can also prepare the file and share it through your device’s share menu.

### Pliant 0.8 · 22 December 2026

- Open the Pliant menu for your everyday file actions. Choose More options for recent files, import, Quest handoff, detachable panels, printer settings and sculpting tips.
- At the bottom of Help, use “What can I do with Pliant?” to jump to the guides for each feature.

### Pliant is now at pliantsculpt.com · 21 December 2026

- Look for the two merging blobs in the top left. Select the logo to open the project menu for files, Help and installation.
- The smaller blob follows your pointer and moves while projects load. Reduced motion keeps it still.
- Your existing .form files still open in Pliant. Choose Open .form… or drop a file onto the editor.
- Each site has its own browser library. If you have an old tab or offline installation, use Download .form there to bring projects across. Keep the original app and its site data until you have checked your copies.

### Install Pliant and take your projects with you · 20 December 2026

- Open the Pliant menu and choose Install Pliant to launch the editor in its own window. On supported desktops, open .form projects from your file manager and right-click the app icon for shortcuts.
- Wait for Ready offline in the menu before you disconnect. You can sculpt, save, export and read Help offline, even if you use a browser tab.
- Drop a .form project onto the editor. Use Cmd/Ctrl + S to update a linked file or Cmd/Ctrl + Shift + S to save a copy. Drop an STL or image to add a reference, or a .cshapes backup to review its contents.
- Choose Project folders & recent files… to keep earlier saves in Versions, reopen recent projects and save exports alongside your work.
- Use Detach panels… to keep Layers or a reference image on another screen. With pairing enabled, Quest handoff… sends an editable copy in either direction.
- Export a 3MF print plate to take a case and lid into Bambu Studio together. Check the face touching the bed for each part. Printer… can upload sliced G-code to OctoPrint or Moonraker.
- Open Help and choose Install Pliant under Start here for the full walkthrough.

### Visual inspection — Phase 15.12 · 20 December 2026

- Open **Build → Assembly → Visual inspection** on desktop or **World → Visual inspection** in VR. Point at a surface to measure a wall, or run a thickness map, clearance check or cross-section.
- In **Design issues**, select an enclosure base, lid and board. Pick a marker, preview a correction in cyan against the original gold outline, then dismiss it or apply it with one Undo.
- Choose Sculpt on desktop or release the Support stick in VR to return to your brush. Samples are approximate and run only on request.

### Manufacturing profiles — Phase 15.11 · 20 December 2026

- Open **Export → Manufacturing profiles** and choose **Inspect model** to compare FDM, resin or custom limits at project scale. Checks run only when requested.
- Check walls, features, fit, bridge spans and overhangs. Choose a build direction and optionally enter a screw diameter for linked PCB posts.
- Save profiles as JSON and calibrate the hole allowance with printed measurements. Example values need testing on your printer. Inspection leaves your sculpt and export settings unchanged.

### Layer roles and purpose — Phase 15.10 · 20 December 2026

- Open **Layer role and purpose** in Layers to see which board, hole and base a mounting post supports. Check linked objects for stale connections after moving parts.
- Add a custom role and purpose to an editable layer. Undo, Redo, recovery and Library copies retain the annotation. Projects with custom annotations use native format v31.
- Local agents can inspect the same links and submit annotations for review. Custom descriptions leave dimensions, attachments and edit permissions unchanged.

### Review enclosure corrections — Phase 15.9 · 20 December 2026

- In 3D Components, inspect an attached board and compare suggested fixes for mounting posts, connector openings, enclosure dimensions and board position. Preview one change, then apply it with a single Undo or cancel.
- Check screw clearance and remaining post walls against sections of the exported STL. A bore that fits in the model can come out smaller in the mesh. Always allow for your printer and hardware.
- Local agents can report problems and propose a correction for browser approval. They can recheck the result after you apply it.

### Enclosure fit and assembly — Phase 15.6–15.8 · 20 December 2026

- Set board constraints in 3D Components. Preview centring, floor gap and minimum side wall together. Linked posts and connector openings follow the board when you apply changes or resize the enclosure.
- Projects with saved constraints use native format v30. Release the constraints to edit the board freely again.
- Local tools can compare lid side gaps with rim contact, measure selected sections against exported STL geometry and check access for the PCB, screws, driver, USB plug, cable and lid. Small obstacles can fall between samples. Confirm physical fit before printing the full assembly.

### Intelligent modelling — Phase 15 · 20 December 2026

- In 3D Components, preview an X/Z centring move on the applied reference. Check the offsets, then apply or cancel. Refit linked features after moving the board.
- Local agents can align and distribute objects, preview a housing with linked posts and connector openings, and apply it in one Undo. Review before applying also covers these plans.
- Inspect sampled separation, surface direction, wall thickness and printability. Check the reported resolution before relying on a small clearance. Confirm fit with the physical parts.

### Desktop tool menus — Phase 11.1 · 20 December 2026

- The Fluid Interface joins canvas icons to their labels. Click either part to choose a brush, move a layer or change the view. Open the brush readout at the lower right to adjust size and strength.
- The starter sphere has more space. Open Layers with the stacked icon at the top right of the canvas. Your choice in Sculpt is separate from Build.
- Use the cube at the top left for view angles and shading. Fit all has an arrow for Fit selected. Flip view turns around the sculpture at the same height, or switches between Top and Bottom.
- Undo and Redo sit beside the logo on wide screens and beside the workspace tabs on small screens.
- Sculpt shows brush size in millimetres and strength. Open Tool settings for exact diameter and hardness. Collapse Sculpt Brush to see the current settings at a glance.
- The brush pauses when you open Build or Settings. Return to Sculpt to resume with the same brush.
- Build opens each tool directly. Find 3D Components alongside References. Tool hints have more contrast when a panel is open.
- Open Settings for the background, lighting, sound, shortcuts and headset controls. Use the arrow on the right of any tool row to expand or collapse it.

### Enclosure sizing and local agent editing — Phase 11.6b · 19 December 2026

- Size an enclosure from selected components and keep any inside dimensions you set. Preview updated mounting posts and openings when a board moves.
- Raspberry Pi 5 is available as a component reference. Check connector sizes and clearances against your board before printing.
- After you approve a local agent connection and allow editing, changes go into Undo history. Turn on **Review before applying** to require approval of proposed changes.
- Agents can resize an enclosure and edit several attachments in one Undo. Longer modelling, image capture, saves and export requests can run in the background with progress and cancellation.
- Projects with linked mounting posts need an editor that supports version 28. Existing projects without links keep their previous file format.

### Larger clay sculptures

- Sculpting now uses indexed geometry, compact Move and faster Clay expansion by default. To turn one off, add `?indexedLiveMesh=0`, `?compactMove=0` or `?fastGrowth=0` to the editor URL. XR batching remains opt-in with `?batchChunks=1`.
- Save, recover and reopen up to 1,500,000 triangles across voxel layers, including hidden layers. Use the updated editor on both Quest and desktop for projects above 1,000,000 triangles.
- Fast, Standard and High now choose 256, 384 or 768 MiB automatically for each GLB or STL export. To set a fixed limit, open Advanced settings and choose Export memory. Fast accepts up to 1,500,000 triangles, Standard 600,000 and High 500,000.

### Sculpt sounds

- Clay now makes a soft spray sound as you sculpt. Larger brushes sound higher, even when you resize mid-stroke.
- A soft thud confirms a stamp or Move. Listen for distinct sounds when you set down a moved layer, finish a new tube, place a connector, duplicate a layer or merge two layers.
- Sound starts at 35% volume. Open Sculpt sounds in the sidebar to preview the cues, adjust the volume, mute sounds or choose a lower or fixed pitch for larger brushes. Your browser remembers your settings.

### Enclosure guides and fine detail — Phase 11

- In Build, open Enclosure and choose **Guide me through an enclosure**. Check available space before previewing a housing.
- In Sculpt, select an enclosure region and choose **Inspect local Boolean** to see small cuts and raised marks. Export quality is set separately.
- Interior grip edits can now update just the affected area of a settled Boolean preview. Changes to the overall bounds can still require a full rebuild.

### Sparse clay is the default — Phase 9 closure

- New projects and clay layers use sparse storage. Choose a **(dense)**
  starter or empty volume when you need a dense project or layer.
- Brush-local surfaces update first during a stroke. Released mesh work
  uses available frame time to finish sooner.
- Project Library, recovery, layer duplicates and Personal Shapes preserve
  the storage backend and voxel spacing of the saved sculpt.

### Larger experimental sparse sculpts — Phase 9.7

- Experimental sparse clay can grow across large gaps at the same detail.
  Native files keep sparse layers and their original spacing on reopen.
- Mirror works with sparse Move when the two influence and travel regions
  stay clear of the mirror plane.
- **Plane Cut → All visible, unlocked SDF layers** can split dense and
  sparse sculpt layers together. Undo restores every source in one step.

### Native projects save as v24 — Phase 8.9a

- All new project saves use v24. Matching primitive definitions rebuild their
  exact fields on open. Sculpted clay, paint and masks travel with the file.
- Older projects still open. The first save from an older Library entry
  creates a v24 entry and keeps the original. The command-line migration
  tool verifies a backup and the reopened project before publishing.
- The 20-source electronics enclosure can save and reopen at its default
  resolution. Project open shows layer progress and offers cancellation.

### Keep enclosure edits saveable and prepare STL faster — Phase 8.8f

- Parametric and assembly edits check the native triangle budget before
  committing. A refused edit leaves the last saveable result available.
- **Marked printable parts** shows progress during Boolean evaluation,
  mesh preparation and STL encoding. Cancel from the export dialog.
- The four electronics validation parts now download from Chromium at
  actual size using the same High-quality mesh settings.

### Prefill connector openings and capture buttons — Phase 8.8d

- Select a Pi 4 or ESP32-DevKitC V4 connector to fill its documented dimensions
  and suggest a wall. Measure any blank fields and preview the finished cutout.
- After moving a component, review **Generated openings** and confirm an
  updated opening. The update keeps its feature identity and supports Undo.
- Choose a captured button for a printable plunger with a separate socketed
  retainer. Export each part at actual size.

### Create openings from 3D components — Phase 8.8c

- Preview and create a measured connector or button opening on an enclosure
  base wall. Use the wall dropdown or pick a wall in the viewport with your mouse.
- Add a separate printable round plunger when you know the actuator travel
  and dimensions. Select it in Layers and use **Export current layer** with STL
  at actual size.

### Place 3D components in the viewport — Phase 8.8b

- Click a component in the desktop viewport. Use **W** to Move, **Q** to Rotate,
  and **Escape** to cancel a drag.
- Snap to an enclosure surface with a millimetre gap. The component panel
  shows wall and clearance warnings as you drag.
- Preview and confirm mounting posts for the Pi 4, Pi Zero 2 W and Generic PCB.
  Component references stay out of STL and GLB exports.

### 3D electronics references — Phase 8.8 (2026-11-23)

- Open **References → 3D Components** to place a Raspberry Pi 4, Pi Zero 2 W,
  ESP32-DevKitC V4, adjustable PCB or tactile switch at a physical size.
- Attach a component to an enclosure base or lid and snap it with a gap in
  millimetres. Preview and confirm Pi 4 mounting posts as editable enclosure
  features. Component references travel with the project and stay out of mesh exports.

### Faster approved enclosure changes through MCP — Phase 8.6e (2026-11-23)

- Approved enclosure plans spend less time preparing their display meshes and
  typically finish with fewer status checks. Review and approve each plan in
  the browser as before.

### Project menu and layer shortcuts (2026-11-18)

- Open the Pliant menu to save in this browser, download a portable
  `.form`, open the Library, or import a project file.
- Use **Edit Text**, **Edit Enclosure**, **Edit Cutout**, or **Edit Mounting
  Posts** on the selected layer to open its settings. Keyboard focus follows
  the shortcut and stays on the layer control when its row redraws.

### Find editing controls from the selected source — Phase 8.6c (2026-11-18)

- Selecting a Text source opens its desktop editing controls. Selecting an
  enclosure cutout or mounting source opens its associated feature settings
  when Enclosure is open.
- Key, Fill, Rim and temporary Inspection lighting now explain their roles,
  including which lights cast shadows. Scale guidance explains fixed-face and
  centre resizing while a supported box is selected.
- Export settings announce what the chosen quality preset does; Save Project
  and Open Project identify native `.form` files. VR detailed text editing and
  headset shadow performance remain acceptance items.

### Key light shadows — 2026-11-16

- Enable Cast Shadows inside Key Light in desktop World Settings · Lighting or
  the immersive Key Light menu. Inspection Light casts shadows whenever active.
  Both use the fitted 1024 × 1024 map and affect visible sculpt surfaces only.
  Fill and Rim do not cast shadows. The Key preference is saved with project
  display preferences; older projects leave it off.
- Shadow rendering adds another scene pass. Quest frame time has not been
  measured; disable shadows if performance drops.

### Editable Text Primitives — Phase 8.5b (2026-11-16)

- Create short single-line text sources from **Primitives**. Edit the string,
  letter height, extrusion depth, letter spacing and alignment; use ordinary
  transform controls to place the source.
- The bundled Helvetiker Regular font keeps cached vector outlines, including
  the counters in A, B, O, P and R. Text can be a raised Boolean source or a
  separate subtractive engraving source.
- Text definitions remain editable through `.form` save/reload, history,
  recovery and Project Library copies, and use the existing STL/GLB export
  safeguards. VR can place default `TEXT`; detailed text editing, Quest and
  physical print acceptance remain open.

### Scale enclosure features in the viewport (2026-11-16)

- Drag a rectangular opening edge with Scale to keep the opposite edge fixed. The enclosure updates the opening size and position together. Through-wall depth follows the wall.
- Drag a mounting post's top to change the pattern height while keeping its feet on the floor. Centre Scale updates the shared post or bore dimensions.

### Move enclosure features in the viewport (2026-11-16)

- Select a cutter, post, or bore in Layers to open its feature in Cutouts & mounting. Desktop Move updates the feature coordinates. Cutouts stay on their wall and a mounting post and its bore move together on the floor.
- The enclosure checks the new placement and keeps it in one Undo step.

### Enclosure cutout and mounting guides (2026-11-15)

- Open Cutouts & mounting from the Enclosure panel. It names the base being edited and shows a live wall or floor diagram. Click the wall diagram to position a cutout, or use the millimetre fields. The floor diagram numbers the posts to match their coordinates. Selecting a post, bore, or cutter layer opens its feature in the panel.
- Add or save features directly, with an optional 3D preview. Rectangular openings can have rounded corners. Rectangular and round openings can taper wider toward the outside while keeping their specified size at the inside face.

### Box Face Resize — Phase 8.5a (2026-11-15)

- On desktop, select a rectangular box in Layers and choose Scale. Hover an edge or face marker to see a thick gold outline and an arrow showing the drag direction. Drag to move one side while the opposite side stays fixed. Use the centre gizmo to scale symmetrically.
- A selected Boolean cutter still shows its original outline, with dashed lines through solid geometry. Each resize takes one Undo step. Press Escape to cancel; orbit if two handles overlap.
- Face Resize is available for rectangular boxes without child layers. Other shapes and immersive controls keep their existing Scale behaviour.

### VR Sculpting Experience Polish — Phase 8.4 (2026-11-12)

- Free Move combines pulling and wrist rotation in a single gesture with one Undo step. Precise Translate, Rotate and Twist remain available. Aim at the sculpt with Surface placement or position the influence at the controller tip with Free placement.
- Move shows two translucent, depth-aware influence spheres. Free Move and the precise Non-Elastic gestures can resize during a pull within the range prepared at grab time. The green Tool-controller ruler shows brush radius or Stamp scale while sizing.
- Layers, World, References and Personal Library use coloured navigation icons with hover labels. References opens immersive placement and Personal Library opens Personal Shapes in the browser. The Tool Wheel uses icons for Mask, Paint and Project, with a thicker menu ray and a larger circular hover tip.

### Personal Shape Stamps — Phase 8.0.1 / 8.0.2 (2026-11-11)

- Personal Shapes → Use as Stamp selects a saved or restored SDF master with its calibrated size and saved Centre/Base centre pivot. Desktop placement and XR single/continuous stamping share Add/Subtract, transforms, symmetry, masks, previews and Undo/Redo.
- Stamping uses an independent exact-value master snapshot. Editing a destination never changes saved assets. No master resampling, silent resolution changes or increased limits.
- Fixture quality/performance measurement now covers actual restored-master stamping. Scalar interpolation removes per-sample temporary arrays. Coarse destinations can lose thin features; large dense operations can be refused by existing memory/history budgets. See `docs/PERSONAL_STAMP_RESULTS.md` for measurements and limits. Physical Quest and print acceptance remain pending.

### Shape Library Backup & Restore — Phase 8.0.0 (2026-11-10)

- Personal Shapes exports portable versioned .cshapes backups with exact SDF masters, metadata, genuine thumbnails and SHA-256 checksums.
- Import validates before preview and confirmation, preserves existing records, copies identifier conflicts, skips previously imported duplicates and commits atomically. Cancellation, corruption, unsupported versions, quota and memory refusals keep existing shapes.
- Safety limits: 64 MiB backup, 100 shapes, 4 MiB manifest, 32 MiB decoded master; import requires a small current project. Physical Quest file picker/download and memory acceptance remain pending. Custom stamps and the modelling engine are unchanged.

### Personal Shapes — Phase 8.0 (2026-11-10)

- Save a selected sculpt or evaluated Boolean root with a genuine thumbnail, name, physical dimensions and Centre/Base centre insertion pivot.
- Browse your persistent browser-local Personal Shapes independently of projects. Rename or confirm deletion, and insert independent editable sculpt copies.
- Masters retain full stored SDF detail with lossless compression and integrity checks. Unsupported evaluation, memory and storage sizes refuse explicitly; keep a .form backup or split the object.
- Insertions support Undo/redo, normal transforms, sculpting, .form saves and STL/GLB export. Procedural construction history is flattened.
- Quest Project navigation can leave XR for the browser workflow; physical headset acceptance remains pending. At this milestone Personal stamps (8.0.1) were pending; see the later stamp release entry above. Component collections (8.1) and agent integration (8.2) remain deferred.

### Learn by making — Phase 7.6.1 (2026-11-10)

- Three illustrated tutorials cover a first clay sculpt, a measured three-slot holder and a box with a separate lid.
- Real desktop screenshots enlarge to their original resolution. Explore the source-accurate Tool Wheel schematic with keyboard, mouse or touch; Quest captures remain pending.
- The 26-page guide adds tool-choice advice, a modelling glossary, practical troubleshooting and experimental curved STL safeguards.
- Documentation remains local pending publication authorisation. No modelling or export algorithms changed.

### Help on the same site (2026-11-10)

- **Pliant → Help ↗** opens the field guide in a new tab while your editor stays open.
- The normal app build now includes the documentation and search at `read-the-docs/`. The same path also works on the development server.

### A guide from first sculpt to printable parts — Phase 7.6 (2026-11-10)

- A new local documentation website in `read-the-docs-pls/` covers desktop and Quest controls, the full Tool Wheel, sculpting, precise modelling, projects, painting, export and local-agent workflows.
- Search the 23 guides with Cmd/Ctrl+K, switch light/dark themes and browse the complete task-based navigation on desktop or mobile.
- Export guidance explains physical sizing, evaluated geometry, detail/resource limits and the optional curved-reduction fallback. The agent walkthrough includes the editable three-slot holder and separate browser approval.
- Build and preview instructions are in the website README. This delivery is local; the documentation has not been published.

### Export controls and optional curved reduction (2026-11-10)

- File type and Quality preset now share the top row. Format tooltips describe STL and GLB; an **Actual size (1:1)** switch below reveals target sizing when turned off.
- Advanced settings offers **Curved reduction · Experimental · STL**, off by default, with a 0.01–0.1 mm surface-tolerance slider. It can reduce eligible meshes and keeps the original when geometry checks or resource limits reject a candidate.
- The result shows **✓ applied** or **✕ fallback**, with the fallback reason. Checks are sampled and do not guarantee print fit; calibrated printable-part exports remain exact.

### Adaptive desktop Boolean editing (2026-11-09)

- Boolean preview stays visible while using desktop tools. Interactive detail adapts between 18³ and 64³ based on measured frame rate; after release, it refines to your chosen preview quality.
- The last completed result stays visible during rebuilding. Draft quality does not change saved geometry or export settings.

### Boolean preview stays within its work budget (2026-11-09)

- Boolean preview now uses the highest resolution that fits its existing work budget instead of refusing ordinary larger layer stacks.
- The status is concise: **Boolean preview · 185³ · Reduced detail**. Export detail settings remain independent.

### Export progress colours (2026-11-09)

- The export progress line changes colour for preparation, SDF evaluation, meshing, optimisation, sizing, validation and file encoding. Stage names and per-stage progress remain visible.

### Correct visible-layer STL Booleans (2026-11-09)

- **All visible layers** now evaluates visible subtraction and intersection layers for STL, preserving the Boolean result instead of exporting cutter solids.
- These exports use the chosen SDF detail setting and identify evaluated geometry in their summary. Final topology checks remain enforced.

### Faster evaluated STL exports — Phase 7.5.4c (2026-11-09)

- Boolean and printable-part STL preparation avoids unused work and temporary copies, with measured gains on curved and mechanical models.
- Evaluated sculpted geometry, physical sizing and final print checks follow the existing pipeline. Curved decimation remains disabled.

### A dedicated export workspace — Phase 7.5.3 (2026-11-09)

- A cleaner **Export…** dialog puts format, physical size and one quality slider first; memory, resolution and the alternate preset selector live under Advanced settings. Target dimensions appear only when target sizing is selected.
- Open **Export…** for sizing, format, scope, quality, memory and reports in one dialog. Review prepared files before downloading; Escape cancels active work or closes the idle dialog.
- A quality slider shows source-count estimates with uncertainty, then measured generated triangles after preparation. It does not remesh while you adjust it.
- Inspect stage timings and resource estimates alongside the existing physical dimensions and STL checks. Curved decimation remains disabled; High retains conservative planar optimisation.

### Simplify tilted flat surfaces (2026-11-09)

- High export now simplifies eligible planar regions at arbitrary orientations, retaining hole boundaries, seam vertices and local/world bounds.
- A small bounded Float32 round-off allowance is reported separately from sampling error. Curved regions, crease transitions and paint remain protected.

### Exports continue when you switch windows (2026-11-09)

- Switching apps or hiding the tab no longer cancels an export. Cancel and Escape still stop it deliberately.
- Automatic interruptions show their cause and are no longer labelled as a user cancellation.

### Fewer triangles on flat surfaces (2026-11-09)

- High-quality exports now simplify whole exact planar regions across mesh chunks, preserving hole boundaries, seams and sharp edges.
- Painted surfaces and curved detail retain their existing geometry. Fast and Standard are unchanged.

### Clearer export failures (2026-11-09)

- Failed exports now say **Export failed**, show the processing stage and underlying reason, and announce an error. Requested cancellation is labelled separately; real failures are retained even if Cancel is pressed at the same time.

### More detailed Boolean exports (2026-11-09)

- Boolean exports use tighter primitive bounds and ignore empty dense layers when choosing the sampling area.
- Choose **Default · up to 192³** or **Extra detail · up to 256³** for Boolean and printable-part exports. The summary reports the actual evaluated resolution.
- Dimensions, intentional sharp edges and clearances are preserved. Denser results still need to fit the selected memory and final triangle limits.

### Export sizing and correctness — Phase 7.5.2 (2026-11-09)

- Export sizing starts at explicit 1:1 project dimensions. Casual target mode starts at 200 mm; deliberate 100 mm remains available.
- STL and GLB share sizing intent, with measured scope/export dimensions, scale and quality shown before encoding.
- Reference STL normalisation is labelled as display sizing. Hard Boolean edges remain intentional; no automatic smoothing or clearance changes.

### Easier local-agent tool discovery (2026-11-08)

- Machine-hostname HTTP connections now use the existing cryptographic UUID fallback for agent client, proposal and activity IDs.

- `get_capabilities` now reports the same scoped-preview support published in MCP `tools/list`, plus the adapter build and current session identity with reconnect guidance.
- A new holder workflow example shows exact dimensions/transforms, three editable slot cutters, Booleans, browser-approved proposals, evaluated bounds, scoped previews and one Undo.

### Tidier agent activity (2026-11-08)

- Recent changes places each action and its time on one row. New entries fade in briefly; existing entries stay steady, with reduced-motion preferences respected.

### Clearer agent change highlights (2026-11-08)

- Agent changes show a green silhouette border for six seconds, including when the visible editor loses focus. **Show me** frames the affected objects and replays their highlight.

### Keep sculpting after an agent restart (2026-11-08)

- Restarting `dev:agent` leaves your scene open. The tab detects the new server and opens the approval prompt automatically. Use **Local agent access → Approve connection** to connect to the new session without reloading. Fresh approval is still required.

### Agent inspection cleanup (2026-11-08)

- Local agents can request isolated object and printable-part previews, including evaluated Boolean cuts and arrays, with identity and geometry metadata.
- Added a roadmap separating implementation from browser, Quest and print verification, including deferred export optimisation.

### A tidier tyre dial (2026-11-07)

- Tyre shape now uses whole numbers, a clear readout and **0 = Torus / 100 = Tyre** endpoints. New primitive dimension labels are shorter, with the ring-radius explanation tucked into a tooltip.

### Round donut, firmer tyre (2026-11-07)

- Torus now has **Tyre shape · 0–100%**: keep it round or add a flatter tread and firmer shoulders. Ring size and hole diameter stay put.
- Curved primitive previews have fewer wireframe lines, making their silhouettes easier to read. Applied shapes keep their full detail.
- Cone tip entries stop at zero. No inside-out horns, please.

### Four more starting points (2026-11-07)

- **Cone, Capsule, Torus and Pyramid** join Primitives on desktop and Quest. Tiny horn? Rounded handle? A respectable donut? Start with exact dimensions and keep editing them.
- Cone tips can be sharp or blunt. Capsule height includes both rounded ends; torus fields clearly separate ring radius from tube diameter. Pyramid width, depth and height stay editable.
- Native saves, recovery, Library copies and approved local-agent plans retain the sources. Thin features still need export and slicer checks; no surprise Bake.

### More room for export cleanup (2026-11-07)

- Export memory now offers 256 MiB (default), 384 MiB and 512 MiB budgets. Choose a higher budget for larger Standard or High exports on devices with memory to spare; total browser memory can be higher.
- Unified Boolean cleanup preserves winding across mesh chunks. Memory rejections show estimated and available workspace; triangle and topology limits still apply.

### Scene previews recover after switching desktop focus (2026-11-07)

- Fixed live Boolean evaluation staying paused after switching away from the desktop editor, which could leave agent scene captures stuck at `render_pending`.

### Visual inspection for local agents (2026-11-07)

- Approved local agents can request model-only PNG views from six angles, with evaluated display geometry and sampling metadata.
- Captures use a separate camera, exclude references and editor UI, and leave your sculpture, selection and Undo unchanged. Pending geometry returns a clear limitation.
- Development-only, read-only access; screenshots help judge layout but cannot verify dimensions, watertightness or physical fit.

### Cleaner cutout and mounting controls (2026-11-07)

- Feature fields are grouped into placement, position and size, with short wall names and a clear Preview / Apply sequence. Extra cutter reach is tucked under Advanced.
- Mounting posts use numbered X/Z coordinate rows instead of a JSON text box. Round openings show a single diameter field.

### Wall ports and floor mounting features that follow enclosure edits (2026-11-07)

- Add rectangular or round wall openings in **Enclosure → Cutouts / Mounting Features**. Their named wall association follows enclosure size and wall/floor changes.
- Add up to four mounting posts from your own centres and dimensions. Posts and bores remain editable live Boolean sources; no board specifications or printer tolerances are assumed.
- Preview, apply or remove each feature with one Undo. Native saving, recovery, Project Library copies and optional local-agent proposals retain the association.
- Attachment authoring is desktop-only; Quest can resize saved features with the existing enclosure workflow. Layer, sampling and export limits still apply; physical fit needs slicer and print checks.

### See what your local agent changed (2026-11-07)

- Successful agent edits briefly outline the affected objects. Open the sparkle panel for recent changes and click **Show me** to find them.
- Batches appear as one activity, with object names and results. Feedback stays separate from your sculpture and Undo history.
- Optionally remember your editing choice on this browser; each new connection and proposed plan still needs its own approval.

### Larger STL exports with bounded validation (2026-11-06)

- STL exports support up to 600,000 triangles when the memory budget allows. Topology checks use compact typed buffers and remain cancellable.
- Full-resolution Turtle export was verified at 365,994 triangles without reducing resolution. Its companion report retains shell and winding warnings for slicer inspection.

### Full-detail Boolean export in stages (2026-11-06)

- Unified Boolean export can evaluate larger scenes in stages while keeping the same grid and up to 192³ resolution. Shapes are combined in their original order, with one continuous final mesh.
- Progress shows the evaluation stage and supports cancellation. Editable sources and Undo history remain untouched.
- Memory and triangle limits still apply. Preview retains its smaller work limit; the old misleading “Array evaluation” error now identifies Boolean evaluation.

### Stretch spheres into ellipsoids (2026-11-06)

- Spheres now have independent width, height and depth. Drag an axis handle or edit dimensions to make elongated or flattened shapes.
- Local agents can create, resize and preview ellipsoids. Booleans, STL/GLB export, Undo and native saving retain the stretched shape.
- Ellipsoid projects use native format v18; ordinary spheres and earlier project formats remain supported.

### Tapered cylinders and flexible primitive sizing (2026-11-06)

- Cylinders now have separate top and bottom diameters, making tapered solids and cutters for flared openings. Both controls appear in Primitives and are available to local agents.
- Agents can resize box width, height and depth independently, or scale cylinder height separately from its circular end diameters. Sources remain editable and changes support Undo.
- Tapered projects use native format v17; use this app version to reopen them.

### Quieter desktop agent controls (2026-11-06)

- A small sparkle icon with a green connection dot replaces the open MCP panel. Click it to review proposed commands or manage access; incoming plans never open a popup or take focus.
- Enabling editing collapses the controls. Each modelling plan still needs separate approval.

### Review local agent plans before applying (2026-11-06)

- Local agents can propose a multi-step model and show its additions, edits, deletions, object dimensions and exact commands before changing the scene.
- Approve each plan separately in the desktop editor, or reject it and request a revision. Approved plans apply once with one Undo action; stale or expired plans are refused.
- Preview checks source geometry, not final printability. Optional development MCP access only; Quest synchronisation remains deferred.

### More modelling tools for local agents (2026-11-06)

- Optional local MCP access now supports editable Booleans, arrays, groups, printable parts, connectors and enclosure updates.
- Agents can inspect geometry, discover supported capabilities and preview or apply multi-command edits as one Undo action.
- Browser approval and explicit editing permission remain required. Sampled geometry checks do not verify physical printer fit.

### Easier agent connections and more room to build (2026-11-06)

- Configure the local MCP connection once; new development sessions are discovered automatically. Browser approval and editing permission stay under your control.
- Work with up to 16 layers, within the existing resource budgets. Native projects keep all layers; projects above eight layers require this newer app.
- Agents now have dedicated Move, Rotate and Scale tools that preserve the rest of each object's pose and support Undo.

### Clearer local agent approval (2026-11-06)

- Local agent access now matches the editor, with a compact connection icon, an editing switch and a separate revoke action. Dismiss the panel and reopen it from the small corner icon. Connection errors offer more specific recovery steps.

### Local agent access for developers — Phase 7.3 (2026-11-06)

- Start with `npm run dev:agent` to connect Codex or Cursor to the open local editor. Approve the connection in the browser, then choose whether to allow editing.
- Agents can inspect objects and dimensions, create or adjust shapes and enclosures, preview supported edits and Undo changes. Edits use the same modelling commands and history as the editor.
- Normal startup and production builds keep agent access off. Access can be revoked at any time; setup and removal instructions are in the local MCP guide.

### A tidier enclosure panel (2026-11-06)

- Hover over **Enclosure** for a short explanation. Size, wall and lid settings are grouped into compact rows, with a live outside-size summary.
- New/edit controls show the current mode, and the next preview or apply action is highlighted.

### Clearer enclosure editing (2026-11-06)

- **Enclosure** uses simpler wording and opens a loaded enclosure for editing. Choose **Preview changes** to see the new size, then **Apply changes** to keep it.
- Resizing keeps extra live Boolean operations and cutters, so openings such as USB ports can stay editable. Cutters keep their existing placement; check them after moving a wall.

### Editable enclosures and removable lids — Phase 7.1 (2026-11-06)

- **Enclosure recipe** creates a hollow base and separate friction-fit lid with editable cavity, wall, floor, corner, lip and clearance dimensions. Available on desktop and in VR under **Measure & Precision → Primitives**.
- Stage and review before confirming; creation or recipe updates use one Undo action. Source shapes stay editable, and native saves, recovery and Library project copies retain the recipe.
- Export base and lid separately at the same physical mm scale, with closed-mesh validation and resolution warnings. Screw lids are deferred; slicer checks, physical Quest testing and printed fit remain pending.

### Headless modelling tools — Phase 7.0 (2026-11-06)

- Local scripts can create and edit objects, groups, arrays and printable parts, inspect their relationships, and save native projects without VR input.
- Apply ordered edits as one Undo action, or preview them without changing the project. Stale edits are rejected and failed batches roll back.
- A runnable Node example demonstrates editable Boolean subtraction and printing diagnostics. Diagnostics describe sampled geometry and do not guarantee physical fit or printability.

### Scale each repeated item (2026-11-06)

- **Array / Repeat → Scale per item (%)** applies a recurring multiplier to linear or radial copies. At 90%, sizes are 100%, 90%, 81%, 72.9% and so on. Use 100% for equal sizes or more than 100% to grow each copy.
- Scaling stays editable and supports Undo, save/recovery, export and Bake. Projects with progressive scaling require this version or newer.

### Clearer array state controls (2026-11-06)

- The array toggle shows **Array enabled** or **Array disabled**, with a selected appearance when enabled. Clicking it switches the actual array state.
- Remove array is a compact **×** button with a tooltip and accessible name; removal supports Undo.

### Radial array gaps and clearer actions (2026-11-06)

- Radial arrays now have **Gap between copies (mm)**. It adjusts the circle centre to separate neighbouring source bounds while keeping the original object fixed. Linear arrays retain their own Spacing setting.
- Array fields keep unfinished edits when you tab away. The action reads **Create array** for a new pattern and **Update array** for an existing one.

### Export directly from assembly preview (2026-11-06)

- **Export current layer** and **Export all layers** accept the first tap while the assembly preview is finishing, then export automatically. Immediate progress feedback confirms the request; repeated taps cannot start duplicate jobs.

### Restore assembly previews and export reliably (2026-11-06)

- **Assembly → Show assembly preview** shows the peg and socket result again. Saved projects and recovery checkpoints remember this view and rebuild it when opened. Selecting a layer keeps the preview visible.
- Boolean exports release temporary display caches and prepare geometry in bounded chunks. Stock boxes with the default peg and socket now export at High quality within the existing memory budget. Print reports include the actual Boolean sampling spacing; geometry and topology limits still apply.

### Delete live Boolean sources directly (2026-11-06)

- Select a peg, socket cutter or other live Boolean source and press **Delete**, or choose **Delete layer**. Its uses are removed automatically; **Undo** restores the layer and its operations together.
- **Live Boolean Shapes** has a **Delete source** action beside each operation. **Remove from result** keeps the source layer. The explanatory paragraphs have been removed.

### Size primitives before creating them (2026-11-06)

- Expanding **Primitives** shows a temporary creation preview with draggable size handles. Box handles change width, height and depth; cylinder handles change diameter or height; sphere handles change diameter. Dimension fields update with the handles, and typing a size updates the preview.
- Choose **Create** to add the sized shape as one undoable action. Closing the section hides the preview; Escape during a drag restores its previous size. **Edit selected** uses the existing source resize handles.

### Place peg-and-socket joints by tapping (2026-11-06)

- Fixed the preview error for two default boxes with stock peg settings. The assembly now displays within its preview budget and reports its effective detail level.

- In **Assembly → Peg & socket**, set diameter, length and clearance, then choose **Place peg & socket**. Tap the peg’s layer, tap the socket’s layer, then tap the joint face to create them.
- A live wire preview follows the surface and automatically matches the socket position and direction on the other layer, including separated components. The other layer is shown as an outline while placing the joint.
- Socket sizes follow the peg and clearance automatically. Manual sizes and coordinates remain under **Advanced**. Creation is one undoable action and opens the evaluated assembly preview when the quality budget allows it.

### Check fit by tapping two layers (2026-11-05)

- Open **Assembly → Check fit**, then tap two layers in the scene or desktop Layers list. The second tap checks them automatically; ordinary layers need no printable-part setup.
- Read the gap or overlap result directly over the canvas. Selection outlines and step-by-step prompts show what to tap; **Escape** or **Cancel** exits safely.
- Peg/socket, alignment and part/export controls now live in separate collapsed sections. Use **Pick two layers** for connectors or alignment; new printable parts are created only when you apply those operations.

### Delete layers with the keyboard (2026-11-05)

- On desktop, press **Delete** (or **Backspace** on a Mac keyboard) to remove the selected layer. **Cmd/Ctrl+Z** restores it. Typing in fields and holding the key will not delete additional layers. A brief on-screen message confirms deletion or explains when only one layer remains.

### Phase 6.6 — Assemble parts and check their fit (2026-11-05)

- Define named printable parts from existing layers, assign their components, and keep them independently editable. Find **Assembly / Fit** on desktop or in VR under **World Settings → Measure & Precision → Primitives**.
- Inspect approximate gaps and interference in millimetres, with nominal-clearance settings, resolution warnings and candidate collision markers. Fit checks are approximate and cannot guarantee a physical fit.
- Align centres, bounding faces or axes with deliberate offsets, and create editable peg-and-socket geometry with explicit dimensions and radial clearance. Undo connector generation as one action.
- Preview the evaluated assembly without joining its parts, then export individual calibrated STLs with companion print reports. Parts and editable connectors travel with saved projects and recovery checkpoints.

### Phase 6.5 — Repeat objects with editable arrays (2026-11-05)

- Create editable **Radial** and **Linear** arrays from Primitives/Array on desktop or **World Settings → Measure & Precision → Primitives → Array/Repeat** in VR. Set count, axis, total angle or physical spacing, pivot, centred distribution and whether copies rotate with the array.
- Array copies remain linked to their source and update when it changes. Toggle the array or its source visibility; edit its settings later, then choose **Bake** only when you need an independent sculpt layer.
- Exported GLB/STL evaluates repeated geometry and live Boolean operands. For example, repeat a cylinder as a Boolean cutter to make mounting holes; the cutters do not export as extra visible parts.

### Phase 6.4 — Snap objects to surfaces (2026-11-05)

- Turn on **Surface snap** in Transform options to place a selected object on a visible sculpt or imported STL surface while moving it. A live point-and-normal marker shows the current hit; freehand placement remains the default.
- Preview a candidate under the desktop pointer before dragging or under the tracked VR Tool ray before gripping. Choose surface hits, scene axes/centre, or visible target bounding-box faces/centre, with a physical snap radius for alignment targets.
- Choose position-only placement or align a local axis to the surface, adjust the offset in millimetres, flip the normal or set a rotation around it. Snapping keeps the object's size and editable source intact and records as one undoable transform.
- Visible locked STL references can guide placement without becoming editable geometry. Boolean display surfaces stay distinct from their source shapes; self and hidden/locked sculpt targets are skipped.

### Phase 6.3 — Cuts that stay editable (2026-11-05)

- Keep editable source shapes visible while moving or resizing a live Boolean. Use desktop **Scale (R)** to change Box width/height/depth, Cylinder diameter/height or Sphere diameter with local-axis handles; the centre handle changes all dimensions together.
- Add, subtract or intersect primitive shapes and sculpt layers with **Live Boolean Shapes**, now directly inside the selected layer’s desktop Layers card, or in the VR Layers menu. Move, rotate or resize a cutter later to change the result without rebuilding your original shapes.
- Inspect and edit source shapes, change or reorder operations, toggle them on/off and undo changes. Choose **Bake** when you want a separate sculptable result; the existing plane Cut tool still splits layers independently.
- Live operations stay editable through saves and recovery. Result exports leave cutters out, and reject previews that are still rebuilding or too coarse for the chosen detail.

### Phase 6.2.1 — Foundations for assisted modelling (2026-11-04)

- Prepared core modelling actions for future assisted editing, with stale-scene protection, cancellation and undoable object deletion. This milestone adds no AI service or agent control panel.

### Phase 6.2 — Editable primitives (2026-11-04)

- Create precisely sized **Box, Cylinder and Sphere** objects in **Primitives** on desktop or **World Settings → Measure & Precision → Primitives** in VR. Position a preview with your Tool hand, adjust its size with the Tool stick, then tap the Tool trigger to place it. Cancel from the Support-hand menu.
- Desktop **Primitives** has visual shape cards, separate Create/Edit views, compact dimensions and a unit switch. Position and rotation controls tuck away, with Restore and Bake shown when editing a selected primitive.
- Edit dimensions in millimetres, centimetres or inches, enter exact transforms, duplicate and parent primitives using Layers, and restore their initial dimensions later. Parameters stay editable through saving and recovery.
- Choose **Bake to Sculpt Layer** when you want to use sculpting, Cut, Mask or Paint. Baking keeps the editable source and supports Undo/Redo. Cut keeps its full Tool Wheel button.
- GLB exports now use project calibration in metres. STL keeps its explicit target-size override and optional project-scale sizing. Projects containing primitives require this version or newer to reopen.

### Phase 6.1 — Measure and place precisely (2026-11-04)

- Open **World Settings → Measure & Precision** in VR, or **Measure & precision** on desktop, to measure surface distances and three-point angles in millimetres, centimetres or inches. Keep, reposition or remove annotations on sculpts and STL references.
- Enter exact positions, rotations and proportional target dimensions for layers and groups. Optional 0.1, 1 or 5 mm movement snapping and adjustable angle steps help with placement; transforms support Undo/Redo.
- Save physical calibration and measurements with your project. STL export can use the project’s physical scale, or your existing target longest dimension; its report explains the applied sizing.

### Studio sky and horizon (2026-11-04)

- **World Settings → Studio Background → Skybox** now starts On with a neutral-grey sky and lower background. The horizon stays level as you look around: look up for sky, or down for the lower colour. Available in VR Studio and the desktop preview; your On/Off choice saves with the project.
- With Skybox Off, your chosen background colour fills the desktop and VR Studio view. With it On, the colour tints the lower half. The ground grid stays independent, and Passthrough always keeps your real room visible.

### Phase 6.0.3 — Support hand shortcuts at a glance (2026-11-04)

- Four small arrow tabs sit over the centre of your Support controller, with Undo, Redo, Tool Wheel and Layers icons drawn directly on them. Faint neutral arrows have no outlines, words or floating panel, and follow the measured angle of the Quest controller top, sitting below its surface with a finely adjusted controller-relative alignment. Shortcut icons sit farther out to clear the controller, with shorter triangle tips, clear transparent gaps separating the four tabs, and a circular inner edge tucked beneath the rounded controller face. Hold Up or Down to use menus; shortcuts still pause during sculpting and grabs.
- The guide follows your Support Hand when you swap dominance, turns with your wrist, and uses your VR UI Size in Studio and Passthrough. It hides when tracking is lost or it gets too close to your face.
- Prefer a clear controller view? Switch **World Settings → Preferences → Support shortcut guide** Off. The choice saves with your project; new and older projects start with the guide On.

### Phase 6.0.2 — Easier desktop layer rotation (2026-11-03)

- Select and rotate a layer directly from its visible surface without picking a gizmo handle. Rotation defaults to free view-space movement; hold **R**, **F** or **V** during the drag to constrain it to X, Y or Z. Existing rotation handles remain available.

### Phase 6.0.1 — Cleaner code and faster test feedback (2026-11-03)

- Added consistent Biome formatting and lint checks for project code.
- Added quick, focused, changed-file and full test commands, with bounded parallel runs and TAP/JUnit reports.
- `npm run check` now verifies formatting, lint, strict TypeScript, production build and every test.

### Phase 6.0 — Cut, project previews and clearer snapping (2026-11-03)

- Find Cut directly on the VR tool ring, with its own split-plane icon, or open it from the desktop controls. Adjust the plane, review its position and cut the sculpture into two editable layers. One Undo restores the original.
- Cut the active layer or all visible, unlocked sculpt layers together.
- Recognise saved browser projects by their sculpture previews in the desktop and VR project libraries. Projects without a preview show a placeholder.
- Angle Snap dims when the current tool cannot use it. During a snapped straight stroke, a single guide extends from the starting point along its direction. Move rotation and twist show a guide at the snapped angle.

### Phase 5.4 — Easier desktop painting (2026-11-03)

- Shape Library uses the same stamp symbol as VR.
- Compacted the desktop Shape Library, with paired Move/Rotate controls and shorter stamping hints.
- Hid routine Autosave off and waiting messages to keep the sidebar compact.
- Keep your paint when the pointer slips off the sculpture. Painting pauses off the surface and resumes when you return, without drawing across the gap. Undo and Redo still treat it as one stroke.
- Paint now has its own canvas tool icon, with colour selection, radius and strength in its expanded controls.
- Smooth has quick radius and strength controls beside the canvas, with values kept in sync with the sidebar.
- Restoring before VR entry uses a single in-app dialog with progress and an Enter VR button.

### Phase 5.4 — Smoother VR layer editing (2026-11-03)

- Browse longer layer lists with smooth tool-hand stick scrolling. A subtle down arrow shows when more layers are waiting below.
- Keep track of your sculpture with compact, colour-coded rows, clearer child indentation and centred names. Eye and padlock icons put visibility and locking within easy reach.
- Adjust editing detail from Layer Options with Increase Res and Decrease Res beside Transform. Review the confirmation before resampling, which clears that layer’s sculpt Undo history.

### Phase 5.4 — Interface refinements (2026-11-03)

- VR layer options have a clearer layout, with Increase Res and Decrease Res beside the transform control. Resolution changes require confirmation.
- Shorter VR layer rows and stronger child indentation; use the tool-hand stick for smooth scrolling, with a subtle down arrow when more layers are below.
- Clearer Menu size control and centred layer names with compact status badges; visibility and locking are shown by their icons.
- Layer drag handles use a clean three-line grip with a hover hint; locked padlocks now have a clearly closed shackle.
- VR layer rows use eye and padlock icons; drop into empty list space to detach a layer.
- VR layer dragging now shows a layer-colour cursor, an outlined destination, and clear attach, detach or invalid-drop feedback.
- Increased VR menu text resolution and strengthened small text for clearer reading.
- Slimmed the Tool Wheel’s bottom strip so Mask, Paint and Project sit slightly above it.

### Phase 5.4 — Release Readiness (2026-11-01)

- Organise your sculpture with less clicking: drag one layer onto another to make it a child. Move, rotate or scale the parent to adjust them together, or drop a child on Outside to detach it without moving it.
- See your changes as you make them. In Boolean preview, transforming a layer temporarily shows the live layers, then returns to the updated combined result when you finish.
- Find and manage layers at a glance with colour swatches, indented children, collapsed child counts, and eye and padlock controls on each row.
- Rename layers with Enter, duplicate with one click, and reorder using compact arrows. Empty layers delete without a confirmation prompt.
- VR / WebXR Diagnostics now sits at the bottom of the sidebar.
- Enjoy a quieter sidebar with brush tooltips, a compact Layers / Boolean switch, and optional preview settings tucked away below the layer list.
- Catch up on recent improvements in this collapsible What's New panel below Print Report.

### Phase 5.3 — 3D Printing (2026-11-01)

- Import ASCII and binary STL meshes as movable reference assets.
- Export sculpt layers or Boolean results as millimetre-sized STL files.
- Review print reports for open edges, winding, degenerate triangles and connected surfaces. Unsupported checks still need slicer inspection.
- Choose STL or GLB with one format selector; download prepared STL files from Print Report.

### Phase 5.2 — Performance (2026-11-01)

- Paint colours refresh in stages and skip unchanged surfaces.
- Move previews preserve base colours while painting finishes.
- Optional performance capture helps investigate long-session responsiveness. Physical headset performance remains to be validated.
