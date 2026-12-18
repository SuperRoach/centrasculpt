# Updating the field guide

## Begin with a reader’s task

1. Read the newest entry in [the review log](REVIEW_LOG.md) and the first open items in [the backlog](BACKLOG.md). Pick the highest-impact problem you can reproduce. Record any fresh feedback in the reader’s own words with identifying details removed.
2. Open a fresh browser session. Follow the published steps in order without relying on your own saved projects or shortcuts. Note the first point where you hesitate, see different words, need an unstated setting or cannot tell whether a step worked.
3. Check the current UI, then the implementing code or test. Record the build, route, action, expected result and observation. Treat roadmap documents as background. Distinguish source review, a desktop run, an actual headset session and a printed sample.
4. Fix that problem and check every place where the same label or assumption appears. Prefer a small, verified improvement over adding more pages.

## Write a lesson someone can finish

- Lead with the result. State the starting project, required equipment and approximate time. Save existing work before switching projects. Describe which actions clear Undo.
- Use short headings, verbs and exact on-screen labels, including spelling such as **Center**. Explain a new modelling term at first use. Put coordinates beside the object they describe. Give units, axis order and a concrete check after applying numbers.
- Tell readers what to look for and how to recover if they see something different. Show a real warning if it changes their next choice. End with an editable copy and a way to check the result.
- Write for desktop first. Mention Quest where the action or limitation changes. Describe the Tool and Support roles. Keep developer setup and agent commands optional.
- Keep the existing route in `content.json`. Write tutorial bodies in `tutorials/<id>.html`. Use one-line `<h2>` headings for the contents list and preserve named anchors. Page titles and descriptions feed the home cards and directory. Keep the page understandable without images, scripts or colour.

## Capture only what helps

From the repository root with dependencies and Playwright Chromium installed, build the app and run the affected lesson. Run the tasks in sequence so that the renderer and manifest have a single writer.

```sh
npm run build
node read-the-docs-pls/capture.mjs face
# Other choices are holder, enclosure and label. Omit the name to run all four.
```

The runner starts a loopback preview of the root production build, uses a new browser context per lesson and closes it on completion. It uses normal UI actions and disposable downloads. `CENTRA_CAPTURE_URL` optionally selects an already running build at `http://127.0.0.1:PORT/`. `PLAYWRIGHT_CHROMIUM_EXECUTABLE` selects a compatible browser.

- Use `controls` for a button with its label or one adjacent landmark. Use `model` for the result and an overview only for workspace orientation. Capture the actual editor at 2× density. Keep the pointer, unrelated panels, transient loading messages and private details out. Wait for a finished preview and check whether a dialog or sticky header obscures the target.
- Set the image description in `capture-tutorials.mjs`. Use `<figure data-shot="slot">Only X changes between cutters. Use a minus sign for the left one.</figure>` in the article. The description tells a screen reader what is visible. The caption tells the reader why it matters. Avoid drawing on the screenshot.
- The manifest records the editor bundle, local URL, time, viewport, crop in CSS pixels, device scale and PNG dimensions. A failed walkthrough leaves that task’s prior images in place. Inspect diagnostic captures in ignored `work/guide-review/` and rerun after fixing the cause. If retiring an image, remove its action, references and source PNG together. Regenerate the owning lesson.
- Inspect every changed image at article width and actual pixels. Look for cut-off text, excessive empty space, focus rings over values, incomplete shading, accidental duplicates and captions that disagree with what is visible. Inspect mobile and desktop in both themes. Replace or omit a weak image.

## Check and record

```sh
npm --prefix read-the-docs-pls run build
npm --prefix read-the-docs-pls test
npm --prefix read-the-docs-pls run test:browser
npm run test:quick
npm run check
```

Use the [preview instructions](README.md) to check Pagefind and the nested deployment path. Check links from the home page, headings, keyboard focus, Escape, touch zoom and reading without JavaScript. Compare exported dimensions with the lesson. Desktop automation cannot establish physical fit, headset performance or comprehension.

Append a dated entry to [REVIEW_LOG.md](REVIEW_LOG.md) with the backlog ID, affected routes, evidence, correction, checks, lesson learned and open questions. Update [BACKLOG.md](BACKLOG.md) in the same change. Close an item when its completion check passes, link to the log and re-rank remaining work by impact and evidence. Carry unresolved issues into the next pass.
