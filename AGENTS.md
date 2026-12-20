# Agent workflow

- For desktop layout, navigation, buttons and menus, follow the [Centra Desktop UI Standard](docs/DESKTOP_UI.md). Reuse the existing controls. Keep shared pattern changes in sync with the [interactive examples](docs/desktop-ui.html).
- For new canvas controls, use the [Fluid Interface principles](docs/DESKTOP_UI.md#fluid-interface) to decide what joins and how labels change.

- Run `npm run test:quick` for fast feedback while editing.
- Use `npm test -- <filename substring>` for focused test files; `npm run test:changed` is conservative and may select the full suite.
- Always run `npm run check` before handing off completed work. It includes formatting, lint, strict TypeScript, production build and every test file.
- Full tests default to four concurrent files. Lower load with `TEST_CONCURRENCY=2`; machine-readable output is available from `npm run --silent test:tap` or `npm run --silent test:junit`.
- Keep Biome's handwritten-file scope; do not format generated output, assets, snapshots, recovery data or `outputs/`.
- Do not commit, push or merge without explicit authorization for the current work.
