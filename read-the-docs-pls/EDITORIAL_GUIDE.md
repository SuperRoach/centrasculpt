# Updating the field guide

## Write like you’re sitting beside the reader

Imagine you’re helping someone make their first label. They click **Create Text** and ask, “Where did my word go?” Start with the answer you’d give them out loud.

> It’s inside the box. You’ll see it when we move it to the front wall.

Use **you**, everyday verbs and contractions. Name the button, say what happens when you click it and give the reader a way back if something looks odd. Read the tricky bits aloud. If you’d have to take a second breath halfway through a step, split it up.

A little humour is welcome now and then, especially when someone might be worrying about a harmless wobble.

> One eye higher than the other? Smiley has questions.

Let the joke be about the thing you’re making. Keep it short enough that you can take it out without losing an instruction. Leave warnings, failed saves, fit checks and recovery steps plain and calm.

## Explain why someone would choose the tool

Start with a decision the reader faces. What are they trying to change, what do they want to keep, and what could go wrong? Put the reason beside the step where it matters. For example, explain that an overlay lets you try a palm rest while keeping the mounting holes editable. When two tools look similar, say when each helps. Finish with something the reader can see or measure to check their choice.

## How precise do we need to be?

Ask yourself, **“Would rounding this change what the reader does?”** If the answer is no, use whole numbers, a familiar comparison or a visual cue. Often you can leave the number out altogether.

| What the reader needs | How to say it |
| --- | --- |
| A sense of size | “The word should be about 16 mm wide.” |
| A visual check | “You should still see the wall inside the O.” |
| A value to type | “Set **Clearance** to **0.3 mm** on each side.” Rounding here would change the fit. |
| Help with a warning | “The gap is smaller than Check fit can reliably measure.” Then explain what to check next. |

Keep decimals when they affect the result, identify an exact setting or explain a real limit. Give units and axis order where they matter. Leave the full readout in the screenshot or review log. Keep exact test values in the capture script. Never round a setting someone needs to copy.

## Find the bit that trips people up

Start with [the latest review](REVIEW_LOG.md) and [the ranked backlog](BACKLOG.md). Pick the most important issue you can reproduce. If a reader spotted it, keep their wording and remove any personal details.

Open a fresh browser session and follow the guide from the top. Where do you first hesitate? Did you know to open **More brushes** because the guide told you, or because you’ve used it a hundred times?

Check the editor and the code or test behind that step. If a roadmap disagrees with the screen, trust what you can reproduce. Fix the instruction wherever it appears. A single clear sentence might be all you need.

## Write a lesson someone can finish

- Show what you’re making. Say what you’ll need, where to start and roughly how long it takes.
- Tell readers to save before switching projects. Point out when they’ll lose their Undo history.
- Match the button on screen, right down to **Center** in an otherwise Australian guide. Explain unfamiliar words as they come up.
- Put the size and position beside the object they belong to. Say what should change when the reader presses Enter.
- Give a way back when things go wrong. If a warning changes the next step, show it. Finish with an editable copy and a way to check the result.
- Start with desktop controls. Bring in Quest when a step changes, and explain which hand does what. Keep developer setup and agent commands optional.

Keep the existing route in `content.json`. The title and description also appear on the home cards and in the directory. Edit the lesson in `tutorials/<id>.html`. Keep each `<h2>` on one line for the contents list and preserve named anchors. A reader should be able to finish with images, colour and scripts turned off.

## Capture only what helps

If you’re pointing out a button, crop close enough to read it. Leave a nearby label in view so the reader can find it. Save the whole editor view for the first tour of the workspace.

With the project dependencies and Playwright Chromium installed, run these commands from the repository root. Capture one lesson at a time so two runs don’t overwrite each other’s records.

```sh
npm run build
node read-the-docs-pls/capture.mjs face
# Other choices are holder, enclosure, label, install, plate, inspect and recovery. Omit the name to run them all.
```

The script starts a local preview, opens a fresh browser session for each lesson and closes it afterwards. It uses the same controls as a reader and keeps downloads temporary. To use a running build, set `CENTRA_CAPTURE_URL` to `http://127.0.0.1:PORT/`. Use `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to choose a compatible browser.

- Use `controls` for a button or panel and `model` for the result. Capture the real editor at 2× density. Wait for it to finish drawing. Keep the pointer, unrelated panels and private details out of the shot.
- Describe what’s visible in `capture-tutorials.mjs`. In the lesson, use the caption to explain what matters. For example, `<figure data-shot="slot">Only X changes between cutters. Use a minus sign for the left one.</figure>`. Keep the screenshot free of drawn annotations.
- Check the image at reading size and at actual pixels, on desktop and mobile, in both themes. Can you read the value? Is a label cut off? Does the picture agree with the step? If the image adds nothing, leave it out.

The manifest records the build, local URL, capture time, viewport, crop, scale and PNG size. If a run fails, the previous images stay in place. Look in `work/guide-review/` for clues, fix the cause and rerun the lesson. To retire a shot, remove its capture step, article references and PNG together, then rerun that lesson.

## Check and record

```sh
npm --prefix read-the-docs-pls run build
npm --prefix read-the-docs-pls test
npm --prefix read-the-docs-pls run test:browser
npm run test:quick
npm run check
```

Read the lesson aloud once. Does it sound like you? Check that every decimal earns its place and that the reader can skip any joke and still finish the step.

Use the [preview instructions](README.md) to check Pagefind and the nested deployment path. Check links from the home page, headings, keyboard focus, Escape, touch zoom and reading without JavaScript. Compare exported dimensions with the lesson. Desktop automation cannot establish physical fit, headset performance or comprehension.

Add a dated entry to [the review log](REVIEW_LOG.md). Include the backlog ID, pages, build, what you saw, what you changed and how you checked it. Be clear about what you read in the code, tried on desktop, saw in a headset or printed.

Update [the backlog](BACKLOG.md) in the same change. Close an item once its check passes and link to the evidence. Put the most useful next job at the top. If you’re still unsure about something, leave the next person a question they can test.
