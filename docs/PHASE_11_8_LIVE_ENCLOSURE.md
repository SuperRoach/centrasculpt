# Live enclosure preview

14 December 2026 · Desktop and shared enclosure controls

## Try it

1. Open **Build → Enclosure**. Leave **Live preview** checked. Use **Frame preview** to centre the proposed geometry without changing the dimensions.
2. Edit inside width, wall thickness or lid clearance. The shaded outline follows valid edits immediately. Pause for 300 ms to check the combination against a temporary copy of the scene. Continue typing at any point. A replacement request cancels the previous one.
3. Switch views. **Solid** isolates the proposed base and lid while rendering. **X-ray** draws translucent source shapes with teal additions and orange cuts. **Technical** shows profile edges and the outside width, depth and height of the base. The coloured shapes are construction guides. The actual Boolean cuts appear in Solid.
4. Choose **Create enclosure** or **Apply changes** when ready. A successful validation enables the action while Solid finishes. The action rechecks the model revision and records one undo transaction. The preview itself creates no layers or history. Use Escape to dismiss a live preview. A first primary click in the desktop viewport dismisses live editing before sculpting. Right drag orbits.
5. Open **Cutouts & mounting** on an existing enclosure. Change the wall, click the wall diagram or enter measurements. Review the proposed opening or posts. Select **Add feature** once. The panel selects the new feature so further changes can be saved to it. Select **New feature** for a second one. Enclosure size edits and feature edits are separate transactions. Apply size edits before placing features.
6. Turn off Live preview for manual staging. **Preview changes** and **Preview in 3D** then show construction guides on demand. Removal and component approvals remain explicit.

## Behaviour and limits

- The instant drawing uses the parametric plan. It omits triangle diagonals, suppresses small facet edges and trims overshoot from the housing cavity and lift-off lip guides. Rounded housing bends use a single guide per corner. These lines are illustrative. Invalid numeric input can retain the previous outline while preventing application.
- The settled desktop preview evaluates the two printable parts independently through the existing SDF compositor with a local 96³ cap. It includes linked openings and sculpt fields. It does not change the application's assembly or export settings. It uses the isolated dry run with the existing 128 MiB staging admission check. The solid pass accounts for editor, composite, staging and preview memory against 256 MiB. If the extra render cannot fit, the validated outlines remain usable.
- The readout gives the coarsest preview sample spacing. Gaps, thin walls and small grips can disappear or look rounded. Use fit inspection, check the exported part reports and print a tolerance coupon when needed. Neither preview nor a successful dry run certifies fit.
- The XR keypad schedules outline validation after dimension entry, lid changes and new recipe selection. The controller still confirms the change. Automatic solid reconstruction and display switches are desktop features. Hardware behaviour and frame rate remain unverified.
- No new native format, remote command, approval path or experimental engine setting is required.

## Local measurements

One headless run per saved electronics fixture, measured from requesting an update of the existing recipe. The last two times include the 300 ms delay. These are indicative local measurements without a display or GPU timing.

| Fixture | Outline | Ready to apply | Solid available | Coarsest spacing |
| --- | ---: | ---: | ---: | ---: |
| 20 modelling layers | 8.3 ms | 578 ms | 1,474 ms | 1.17 mm |
| Same assembly with two sculpted grips | 6.4 ms | 815 ms | 1,879 ms | 1.17 mm |

The initial 64³ trial on the same fixtures produced 1.80 mm spacing and settled in 928 and 1,258 ms. The higher preview cap improves definition while retaining the immediate drawing. This tradeoff is confined to the provisional desktop view.

## Reproduce

Run `npm run test:quick` and `npm run check`. Run `node scripts/enclosure-preview-smoke.mjs` against the production build for isolated Chromium coverage on port 5296. It exercises framing, rapid changes, invalid input, the three display modes, creating and revising, adding and selecting a cutout, cancellation and manual staging. Run `npm run test:studio:browser` for the guided workflow. The headless enclosure tests cover overlay disposal, stale revisions, cancellation during reconstruction, render-state restoration, unchanged native bytes and undo.
