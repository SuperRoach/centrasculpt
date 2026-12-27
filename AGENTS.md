# Agent workflow

## Where to start

Use `src/main.ts` for editor wiring. For feature changes, start with the modules below. A project swap replaces the active layers, so read them from the port at the time of use.

| Change | Start in `src/` | Focused checks after a build |
| --- | --- | --- |
| Open, import, replace or leave XR | `project-open.ts`, `project-staging.ts`, `project-workflow.ts` | `npm test -- project-workflow project-library`, `DEFER_HIDDEN_MESHES=1 npm run test:studio:browser` |
| Autosave, restore and resume | `recovery.ts`, `recovery-ui.ts` | `npm test -- recovery`, `node scripts/sculpt-touch-browser-smoke.mjs` |
| Export controls, downloads and encoding | `desktop-export.ts`, `export-dialog.ts`, `export-sculpture.ts` | `node scripts/export-controls-browser-smoke.mjs`, `npm run test:plate:browser` |
| Layer ownership, undo memory and copies | `independent-layers.ts`, `layer-history.ts`, `layer-duplication.ts` | `npm test -- stability advanced-layers plane-cut` |
| Phone AR placement and fit | `xr-placement.ts`, `xr-tracked-ar.ts`, `xr-scene.ts` | `npm test -- xr-tracked-ar`, `node scripts/tracked-ar-browser-smoke.mjs` |

The Node test compiler discovers top-level `src/*.ts` modules automatically. Tests import their compiled `.mjs` files from `work/test-build/`. Run tests through npm to refresh the cache. Browser checks use isolated profiles and the built editor.

## UI and branding

- For design, UI or branding work, consult the [Pliant brand guide](docs/brand.html) and [brand and activity guidance](docs/DESKTOP_UI.md#brand-and-activity). Open the HTML directly for the interactive preview. Reuse `src/pliant-mark.js` and `src/pliant.css`.
- Edit `docs/brand.html.in` for guide changes. Run `npm run brand` to refresh the tracked standalone guide and artwork and recreate `work/Pliant Brand Kit.zip`. After building the editor, run `npm run test:brand:browser` to verify the guide online and offline.

- For desktop layout, navigation, buttons and menus, follow the [Pliant Desktop UI Standard](docs/DESKTOP_UI.md). Reuse the existing controls. Keep shared pattern changes in sync with the [interactive examples](docs/desktop-ui.html).
- For new canvas controls, use the [Fluid Interface principles](docs/DESKTOP_UI.md#fluid-interface) to decide what joins and how labels change.

## Verification

- Run `npm run test:quick` for fast feedback while editing.
- Use `npm test -- <filename substring>` for focused test files; `npm run test:changed` is conservative and may select the full suite.
- Always run `npm run check` before handing off completed work. It includes formatting, lint, strict TypeScript, production build and every test file.
- Full tests default to four concurrent files. Lower load with `TEST_CONCURRENCY=2`; machine-readable output is available from `npm run --silent test:tap` or `npm run --silent test:junit`.
- Keep Biome's handwritten-file scope; do not format generated output, assets, snapshots, recovery data or `outputs/`.
- Do not commit, push or merge without explicit authorization for the current work.
