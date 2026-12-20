# Sculpt overlays and mesh conversion

## Pick a surface

1. Select an editable primitive, enclosure part or clay object. In **Sculpt → Sculpt overlay**, check **Parent object** and leave **Surface** set to **Pick on surface**.
2. Choose **Raise clay** or **Carve recess**. Choose the edge length and sample count. Click **Pick on surface**, then click the parent where the grip should sit. The outline shows the editable volume. Right-drag to orbit. Escape cancels.
3. Choose **Create and sculpt**. Draw with Add. On a recess layer this cuts the parent. Subtract erases that layer’s marks. To mix effects, create a second overlay on the same parent. Use the layer eye to compare, or undo a stroke or the creation.
4. Move, rotate or scale the parent with its children. A box resize keeps a flat wall pick at its tangential offsets. On a curved primitive the centre projects back onto the resized surface. Clay samples keep their shape. The overlay does not warp to follow later brush edits on the parent.
5. Check the settled Boolean preview. For STL, select the parent or its overlay to export the combined object. For enclosures, export the marked parts separately. Save a **.form** to keep the layers editable. Surface picks require a reader supporting version 29. Existing face placements remain compatible with their original format.

In WebXR choose **Layers → More → Sculpt overlay**, set Edge and Samples, then choose the effect. Release the menu, aim at the object and press the Tool trigger to place. Release and press again to draw with Surface follow. Adjust the radius with the Tool stick.

## Convert an imported STL

Import the file in desktop **References**. The reference viewer centres the mesh and normalises its display size. Check the scale against a known dimension and set its pose first. Conversion uses the current model-space dimensions and orientation, including the turntable transform. The STL file has no unit metadata.

Choose **Clay resolution** (64³, 128³ or 192³) and **Convert to Clay**. **Convert and add overlay…** opens the surface picker on the new clay copy. In WebXR choose the imported STL in **References → More settings…** to set resolution and convert. Conversion retains the original bytes as a hidden reference. Show it to compare. Undoing conversion restores the prior visibility.

Use a closed mesh with consistent winding. The converter checks the triangles, samples signed distance on the sparse lattice and leaves distant exterior pages implicit. Small details and thin walls can disappear at coarse settings. Inspect the result before printing. A rejected or cancelled conversion leaves the source intact.

## Make a grip

1. Create an enclosure in Build or approve an enclosure proposal. Both grips use two of eight project-wide sculpt regions. All 25 modelling slots remain available for the enclosure and later fit edits. Switch to Sculpt and expand **Sculpt overlay** below the brush settings.
2. Choose the base and **Both grips**. Start with a 12 mm edge and 128 samples. Choose **Raise clay** or **Carve recess**. Position the cube centres with signed offsets along the two indicated axes. Rotate to inspect the outlines after **Preview bounds**. Escape or Cancel discards the preview.
3. Choose **Create and sculpt**. With the outlined region selected, set **Diameter (mm)** to 2 and draw on its wall. Add draws the effect, so Add on a recess layer carves the enclosure. Subtract erases that layer's marks. Each stroke is reversible. Select the other grip in Layers. Use the eye to compare with the unmodified surface. Use +Y on the lid for a raised mark.
4. In Quest select either grip in Layers and use Clay with Surface follow. Free space can produce detached material. Workspace navigation does not change the physical dimensions.
5. Revise openings using the enclosure or component workflow. Inspect fit, check the settled Boolean and export each printable part independently. Keep a portable .form backup. A mesh export cannot restore the recipe.

The brush converts diameter to model radius by dividing by twice the calibrated millimetres per model unit. Physical voxel spacing is the source step times the accumulated uniform layer scale times calibration. Aim for at least four samples across a feature. The editor clamps requests outside the brush range. Fine radii are session settings. The saved sculpt is independent of that setting.

## Model and safety limits

- Hidden regions and duplicates count toward the eight. Hiding a layer does not release a slot. Both categories share memory, triangle and file limits, so a complex project can reach those first. A regression fills 23 modelling slots, adds both grips, adds and moves a USB opening in slot 24, then fills all eight regions and checks undo, redo and native reopen.
- A region is an independent, initially empty sparse cube. Its edge spans resolution minus one intervals. At 12 mm and 128³ the step is 0.09449 mm. The preview budgets a fully occupied field including page overhead. Mesh, history and other transient allocations have separate admission checks. Add and Move cannot grow the grid. Leave space for the brush and its sampling margin. Choose a new region for another resolution.
- The layer stores a host ID, a signed local face and, for a surface pick, the local normal. Hierarchy transforms supply the actual pose. Resizing shifts the centre along the face normal and preserves tangential distances and field samples. An out-of-range tangential centre blocks the recipe change. Locked layers can block changes. Reposition or unlock them first. Deleting a host requires removing its regions explicitly. A missing or mismatched host fails validation.
- The evaluator consumes visible regions in composition order on the blank before the saved recipe operations. The stored modifier sequence stays intact. Derived operands participate in part inspection, Boolean display, baking and part export. The upper mating band of the base and the lower half of the lid are excluded. Through-opening cutters continue through raised clay using the section just inside their exterior cap. Marks remain in the source when a cutter crosses them. Moving it away reveals them again. The cavity, lip, posts and bores still use their original recipe fields.
- The paired and numeric face presets use the source bounding box. Rounded corners and tapered sides may sit inside the outline. This is not automatic surface wrapping, minimum wall enforcement or a general collision solver. A deep cut can pierce a wall. A grip can overhang a nearby component. Check unusual tapers, slide rails, manual source changes and all mating surfaces. Sampling can hide small features even when source geometry is correct.
- Local resolution applies to sculpt storage and stroke editing. Whole-result preview and export still sample uniform grids. Recesses do not expand the preview bounds. The independent STL report warns when the resulting step is coarser than the region. Keep the existing 192³ and 256³ export caps and resource guards. No paging, reader, indexing or worker experiment was promoted.

## MCP

Read get_capabilities, scene_summary and list_objects. Use propose_enclosure with the current expectedRevision, title, description and the following recipe, substituting the actual base ID.

```json
{
  "type": "sculpt-regions",
  "hostId": "BASE_ID",
  "regions": [
    { "name": "Left grip", "face": "-X", "operation": "difference", "sizeMm": 12, "resolution": 128, "offsetMm": [0, 0] },
    { "name": "Right grip", "face": "+X", "operation": "difference", "sizeMm": 12, "resolution": 128, "offsetMm": [0, 0] }
  ]
}
```

Read `scene_summary.capacity` before proposing changes. `layers` and `layerLimit` count modelling layers, `detailLayers` and `detailLayerLimit` count sculpt regions and `totalLayers` includes both. The 20-source electronics example has five modelling slots remaining before and after adding grips.

Offsets are physical mm from the face centre in remaining local XYZ order. Configure one to four regions per proposal, with union or difference, 1–200 mm edge and 64, 128 or 192 samples. Review field bytes and spacing before approval. Cancel with cancel_proposal or wait for browser approval of this exact plan before apply_approved_proposal. The synchronous commit is one Undo and preserves selection for MCP. Use get_object or list_objects to inspect sculptRegion, local/world transforms, visibility and parent. Existing transform, flag and rename commands can configure a saved layer. Replacing its resolution in place is unsupported. This adds no remote brush stream or production bridge.

## Handheld workflow check · 20 December 2026

The automated grip test picks a side wall, adds a row of overlapping strokes, widens the base, undoes and redoes the resize, edits the bores and reopens the project. It checks the source field at the wall and inside the holes, verifies that the lid excludes the grip, and measures the relief on the exported base. The browser smoke also imports an STL, converts it, cancels and repeats placement, carves the copy and checks the original bytes in the downloaded project.

A larger handheld example used two 84 mm regions at 128³ for a finger grip and palm rest. After sculpting, the internal width changed from 38 to 42 mm and the four mounting bores changed from 2.5 to 3 mm. The reopened base and lid each exported as one closed component with no winding errors. At 256³ the base needed 569,018 triangles, above the High preset limit. Fast retained the triangles. Eight bore sections measured 2.977–2.988 mm. Side wall checks measured 6.105 and 6.058 mm including raised clay against the original 3 mm walls. The 0.45 mm lid clearance still spans fewer than two samples. Check the mating surfaces and print a fit coupon. Controller tests used simulated input.

## Original face placement measurements · 13 December 2026

Apple M5 Pro, macOS arm64, Node v26.8.1, Chromium 158.0.8127.18. Disposable fixtures only. Runs overlapped other tests, with no controlled thermal or power measurements. These timings describe workloads on the same local build. They do not isolate a code-speed change.

The electronics fixture came from the isolated component MCP smoke. The second workload added two 12 mm 128³ recesses on ±X with 11 samples each, local Y from −0.75 to +0.75, X and Z zero, local radius 0.32, strength 1, hardness 0.5 and 1/90 s per sample. Each field allocated 192 of 4,096 pages. One creation took 36.8 ms. The two strokes including synchronous mesh drain took 247 and 204 ms. Tracked bytes grew from 28,207,008 to 40,434,824. This excludes some runtime and GPU allocations.

| Workload | Electronics, 20 layers | With two grips, 22 layers |
| --- | ---: | ---: |
| Native bytes | 29,290 | 822,149 |
| Snapshot median ms | 1.08 | 1.45 |
| Encode median ms | 29.98 | 77.95 |
| Decode median ms | 31.67 | 79.56 |
| Editor setup median ms | 436.31 | 597.41 |
| First draft median ms | 189 | 255 |
| Settled median ms | 2,895 | 4,542 |
| Settled spacing, mm | 0.864 | 0.864 |
| Settled triangles | 558,936 | 559,076 |

Native runs used one warmup and five repeats, with canonical byte checks. Boolean publication used one warmup and three repeats at a 128³ cap. Field hashes were stable within each workload. The full evaluation remains expensive. The 32³ fit probe reported sampled overlap on both versions, with about 3.93 mm effective spacing and 0.3 mm nominal clearance. Neither result establishes physical fit.

A separate 32 mm wide base with one raised mark and one recess exported at 0.198 mm spacing. Its lid exported at 0.5 mm. Each had one component, zero boundary edges and no blocking report entries. High quality needed a larger budget than the initial 256 MiB attempt. At 512 MiB, one loaded run took 26.2 s for the base and 0.92 s for the lid. The 0.05 mm nominal clearance was below sampling resolution. Verify the mesh and print a coupon.

The quick suite passed 21 tests. The full check passed all 1,901 tests. The final isolated MCP run passed nine scenarios in 130 calls including expected refusals. The production workspace smoke completed all seven guide actions. The production browser test starts with 23 modelling layers, previews and cancels a region, creates it, checks that New Layer stays enabled, enters 2 mm diameter, taps the wall and reopens downloaded bytes with the native decoder. The tap populated 64 pages. The isolated MCP harness covers electronics, component refit, stale revisions, cancellation, exact approval and paired Undo/Redo. Regression cases exercise a USB opening crossing raised clay, worker recovery, remapped Library IDs and simulated XR Surface follow. A Quest 3 was detected over USB. No on-device interaction, sustained frame rate, print, or unaided usability test was performed.

## Reproduction

```sh
npm run test:quick
npm test -- sculpt-overlay
npm run check
npm run test:studio:browser
node scripts/sculpt-detail-smoke.mjs
CENTRA_COMPONENT_REPORT=work/phase-11-detail/components CENTRA_COMPONENT_MCP_PORT=5294 node scripts/component-mcp-smoke.mjs --model-only
```

Run the native benchmark with the two locally generated .form paths after npm run benchmark:studio --. For Boolean measurements set BOOLEAN_BENCH_FIXTURES=enclosure and BOOLEAN_BENCH_ENCLOSURE to each input before running node scripts/benchmark-boolean-rendering.mjs with distinct output JSON paths. Keep private files out of fixtures. Outstanding work includes physical headset testing, reducing preview time, measuring thin-wall accuracy and printed validation.
