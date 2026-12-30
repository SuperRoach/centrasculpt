# Pliant field guide

The public guide has 31 stable routes and four illustrated desktop projects. Start each update with [the latest review](REVIEW_LOG.md) and [the ranked backlog](BACKLOG.md). Follow [the editorial guide](EDITORIAL_GUIDE.md) to reproduce a task, update the instructions and capture original screenshots. The engineering archive lives in ../docs/.

## Same-site app build and Help menu

The app's normal `npm run build` builds the guide and Pagefind index and
includes them at **`dist/read-the-docs/`**. Deploy the complete root `dist/` using
the normal app deployment process. No separate documentation deployment or account
is needed. At a site root the guide is `/read-the-docs/`; a Vite base such as
`/sculpt/` gives `/sculpt/read-the-docs/`.

Click **Pliant → Help ↗** to open it in a new tab and keep the editor open.
The accessible link announces that it opens a new tab. `npm run dev`, `dev:https`
and `dev:agent` also build/serve this path on the same development server. After
editing guide sources, rebuild the guide or restart the development server; generated
docs output is excluded from the app watcher to avoid reloading unsaved sculpts.

```sh
npm ci
npm run dev
# Or verify the combined production output:
npm run build
npm run preview
```

The root install includes pinned Pagefind; a nested install is not needed to build
or serve the combined app. `scripts/docs-vite.mjs` handles the build copy and
restricted development-file serving. Missing guide pages return 404 rather than
falling back to the editor. No preview QA endpoint is copied into the app build.

## Standalone guide build and preview

From the repository root (Node 22+):

```sh
npm ci
npm ci --prefix read-the-docs-pls
npm --prefix read-the-docs-pls run build
npm --prefix read-the-docs-pls test
npm --prefix read-the-docs-pls run preview
```

Open http://127.0.0.1:4176/. `PORT=4180 npm --prefix read-the-docs-pls run preview`
selects another loopback port. Stop with Ctrl+C. Build writes only this site's
ignored `dist/`; it never touches the app's root `dist/`, projects or recovery.
Use HTTP rather than opening `dist/index.html` with file://: module/WASM search
needs a web origin. Rebuild and reload after edits; preview does not hot-reload.

## Edit and validate

- `content.json` holds ordered page records and trusted article HTML. Each tutorial body lives in its matching `tutorials/<id>.html` fragment. Escape literal code examples as HTML.
- `pages.mjs` loads the articles and screenshot manifest. It fills the four home cards, grouped directory and captioned figures. `build.mjs` creates documents, navigation and section links.
- The header uses the editor’s `src/pliant-mark.js` and local Space Grotesk font. A guide-only install falls back to system fonts. Each article gets its own sharing metadata and oEmbed response from `scripts/social-head.mjs`.
- `routes.json`: explicit public route contract. Keep old filenames or supply
  static redirect pages when changing a route. Section IDs are positional; review
  fragment links when changing headings. `tests.mjs` checks every generated link.
- `style.css`, `theme.js`, `app.js`: responsive styling, local theme preference,
  Pagefind Component UI modal search and menu behaviour. System theme is the initial default.
- Pagefind 1.6.0 runs after HTML generation, indexing only article content. The
  Component UI modal and keyboard trigger load from its generated bundle. The
  configured bundle and result paths are relative, so GitHub Pages project
  prefixes work.
Run `npm --prefix read-the-docs-pls run test:browser` for the Playwright smoke.
It uses the root repository's Playwright and installed Chromium. Optionally set
`PLAYWRIGHT_CHROMIUM_EXECUTABLE` to an installed compatible Chromium executable.
Screenshots and reports go to ignored `../work/guide-review/browser/`.

If shell browser launch is blocked by host permissions, keep preview running and
open http://127.0.0.1:4176/__qa.html in a real browser. Click **Run checks**. This
repository-owned harness automates real Pagefind queries, axe WCAG A/AA checks,
all 31 pages at 1440/390/320 px, mobile navigation, theme persistence, shortcut
events and focus return. It also tests `/nested-guide/` as a project-path alias.
These preview-only QA endpoints are not copied into `dist/` or deployed. Keyboard
Tab/Shift+Tab, Escape and visual screenshots still need a real interaction check;
axe alone does not establish complete accessibility or screen-reader usability.

`npm run check` at repository root remains the required app formatting/lint/strict
TypeScript/production build/full-test gate. The guide has its own dependency lock,
static tests and browser checks and does not change the app toolchain or formatter
scope. Root dependencies are needed for MCP schema validation in docs tests.

## Deploy static output — only when authorised

For the combined app, publish the complete root `dist/` (including `read-the-docs/`).
The standalone guide-only deployment below is an alternative.

Nothing in the build or preview publishes. Do not deploy without the owner's
permission. For GitHub Pages, build in CI with the two `npm ci` commands above,
run docs build/tests, then upload **read-the-docs-pls/dist/** as the Pages artifact
using the repository's approved Pages workflow. Configure Pages to use Actions,
and use the usual upload-pages-artifact / deploy-pages steps after approval.
This phase intentionally adds no publishing workflow or hosting identity.

The same directory works on a static host at `/` or `/repository-name/`. Retain
all `.html`, CSS/JS, favicon and `pagefind/` files, including WASM and index
fragments. Keep relative file paths and explicit `.html` routes; no SPA fallback
or server rewrite is needed. Do not upload the repository root, input projects,
`work/`, `.certs`, session credentials or development servers. Preview's QA
endpoints and test prefix alias are development conveniences, not hosting rules.

## Check the two STL tutorials in Bambu Studio

On macOS with Bambu Studio in Applications, run `node read-the-docs-pls/capture.mjs --check-slices` from the repository root after `npm run build`. This optional check replays the holder and FORM lessons in fresh browser contexts and slices the downloaded meshes. Guide screenshots stay untouched.

The check seats temporary copies upright and isolates each slicer session so a window recovery prompt is less likely to block export. It checks the holder floor and pockets and the strokes around both letter openings in the local toolpaths. It expects Bambu Studio’s 0.4 mm nozzle, 0.2 mm layers and relative extrusion with straight moves. Review [the recorded settings](REVIEW_LOG.md#offline-slices) if the slicer defaults change. It discards the test files and never sends a job to a printer.

## VR tool palette artwork

The interactive guide at `tool-wheel.html` uses the editor’s own canvas artwork. Edit the walkthrough in `content.json` and the tool and shortcut explanations in `palette.mjs`. After a change to the icons or badge, run `node read-the-docs-pls/capture-palette.mjs` from the repository root to refresh `palette/` with Playwright. These diagrams show a practice project with Clay selected and Smooth assigned. Keep them separate from headset photos and the desktop screenshot manifest.

## Capture and review

After building the app, run `node read-the-docs-pls/capture.mjs` from the repository root. Supply one or more of `face`, `holder`, `enclosure`, `label`, `install`, `plate`, `inspect` and `recovery` to limit the run. Use `install` to refresh the workspace, project menu and offline status together. The holder and label walkthroughs check the optional edits after measuring the original STL. The [editorial guide](EDITORIAL_GUIDE.md) describes the evidence, manual checks and follow-up process. [SOURCE_AUDIT.md](SOURCE_AUDIT.md) is a historical record. The current findings live in [REVIEW_LOG.md](REVIEW_LOG.md).
