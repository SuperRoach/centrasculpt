# VR menu discovery · Phases 1–5

**Source baseline** — Pliant 0.10.18, revision `58266c63e08ce323c7738da5848a73b32f22c833`. The routes below come from the editor code. **Headset results are pending** for the baseline and all five updates.

## Before the session

Use a spare project with Clay active, Strength below maximum, an unlocked layer named `body` and three-point lighting off. Start with menus closed and controllers at rest. Restore the project between attempts and close any nested panel. Keep the same profile for repeat attempts.

Use a fresh browser profile for each new participant. Set **VR UI size** and **Control hints** in **XR & diagnostics** before entering VR. Opening a workspace menu to configure the trial would already count as discovery. Leave the separate Support shortcut guide in the same state across builds and note whether the participant sees its arrows.

Cover Studio and headset Passthrough, left and right Tool hands, Default and Large menu sizes, and On demand and Hidden hints across sessions. Include a run with reduced motion. Match headset, browser, environment, hand, size, hints and task order across builds. Alternate which task comes first between brush and Layers. Skip practice for the unassisted trial.

## Six timed tasks

Read only the first column. Start timing at the end of each prompt and stop at the outcome in the second column. Accept any working route. Record a request for help or a stop before giving a cue. Mark coached attempts separately. Reset and repeat each task once without coaching. For rename, also note time to the keyboard so typing speed does not mask discovery time.

| Say this | Stop when | Baseline route for the observer | Selections |
| --- | --- | --- | ---: |
| Switch to a brush that softens bumps. | Smooth is selected. | Wheel → Smooth | 1 |
| Make the current brush stronger without changing brushes. | Clay strength increases. | Wheel → Options → Strength + | 2 |
| Show the list of layers in this project. | The layer list appears. | Hold Support stick down | 0 |
| Change the layer name from “body” to “rim”. | The saved name reads “rim”. | Layers → More on body → Rename → Clear name → type rim → Save name | 7 |
| Turn on the studio rig with key, fill and rim lights. | The rig reads On. | Wheel → World → Lighting → Three-Point Lighting | 3 |
| Find where to make a box with a fitted lid. Stop before creating it. | The enclosure controls appear. | Wheel → World → Measure & Precision → Primitives → Enclosure | 4 |

These counts come from exercising all six routes in the baseline workspace menu model with a disposable project. They count button selections after opening the wheel or Layers, including the three letters in “rim”. Opening Layers through the wheel adds one selection. Timing, pointing errors and comfort require headset trials.

## Phase 2 routes for the observer

Keep the six prompts and outcomes above. For Enclosure, the new route is **Wheel → Build → Enclosure**. It takes **two selections** to see the controls, down from four. The other five tasks keep their baseline counts. Record actual times and detours separately.

**World** covers the workspace, including lighting. **Build** contains Measure, Exact transforms, Basic shapes, Array & repeat, Enclosure, Assembly & fit, Visual inspection and Precision settings. Opening **Project** keeps the user in VR. Choosing **My Shapes** there adds one deliberate selection compared with the old wheel shortcut and opens the browser outside VR.

## Phase 3 checks for the observer

Keep the baseline prompts. For the rename task, the route is now **Layers → Options on body → Rename → Clear name → type rim → Save name**. The count stays at seven selections. Record whether the participant finds Options without prompting, notices the hint when aiming and checks the name above the controls before typing.

After timing, repeat the following checks in Standard and Large against light and dark backgrounds.

- Ask which tool moves a light across the surface and which checks for thin walls. Watch for confusion between **World → Lighting → Inspection Light** and **Build → Visual inspection**. Ask whether the turntable is running before opening its controls.
- Open a stack of ten items. Check that eight full rows fit, including a long name that wraps. Scroll to the last row, open **Options** and return. Check the last row is still in view.
- Ask what the eye and padlock do before aiming. Use an indented child of a locked group. Ask what prevents an edit and how to unlock it. Repeat with a hidden parent. Verify the child keeps its own settings after the parent is shown or unlocked.
- Ask for the current paint colour, mask operation and page number. Check that hints appear clear of the controls, especially along the bottom of **Basic shapes**. Aim at all nine tool edges and look for changes to the wrong target.
- Select a locked reference and look for the instruction to unlock it. Before choosing **My Shapes**, importing a reference or switching environments, ask what will happen to the VR session. Verify the warning is visible before pressing.

## Observer notes

On the first opening, record time to the first menu, hand and stick direction used, whether the participant kept holding, and which labels were visible before aiming. Watch whether they find Options in the middle of the lower row or tap A/X and resume sculpting. Ask afterwards which controls they recognised without pointing. Count wrong-layer edits, accidental exits or unintended strokes as failures.

The [editor wheel](../src/xr-menu-model.ts) opens while the Support stick is held up. The Tool trigger selects and releasing the stick closes it. The [renderer](../src/xr-menu-view.ts) shows one name outside the ring as the artist points. Check whether people recognise the lower shortcuts and can read their names and states on hover. After the timed tasks, ask where they would find saved shapes. Stop before selection and ask what they expect My Shapes to do.

Keep guided practice separate from first use. Record any earlier exposure to “Which hand do you sculpt with?” and “Try the tutorial”. After timing, use **World → Preferences → Start sculpting tutorial**. Complete the face, then choose **Learn more → Smooth**. Check that the [lesson](../src/xr-practice-lesson.ts) names the correct stick and trigger for choosing Smooth and that the [practice wheel](../src/xr-practice-wheel.ts) prompts release before sculpting. Check that the original project returns after **Finish → Leave without saving**.

## Phase 1 checks on Quest

Run these separately from timed trials so the instructions do not coach participants.

- After choosing a hand or skipping setup, rest the controllers. With hints enabled and the Support stick centred, expect a card after 650 ms of idle time for up to six seconds. For a right Tool hand, it reads “Hold the left stick” with “↑ Tools” and “↓ Layers”. Swap hands and check both prompts reverse. A timeout alone should allow the card on the next VR visit.
- Try the wheel first in one fresh profile and Layers first in another. The first visible menu should say which trigger selects and which stick to release. Check the title, status, hover details and Menu size remain readable. After closing and re-entering VR, the two cues should stay gone. With storage blocked, repeat within the same page.
- With Control hints Hidden, neither cue should appear. Check that practice, edits, grabs, warnings and save feedback take priority. Practice alone should leave discovery available. Try moving the stick before the first headset pose and during tracking loss. No unseen menu should dismiss the guidance.
- Release while reading, while aiming and while holding the trigger. Check the menu closes, no confirmation is accepted and sculpting needs a fresh press. Verify left and right still undo and redo. Check for accidental closes, strain and missed targets at both sizes and in both environments.
- Check that the globe and cog read as World settings on the wheel, Layers and World. Compare the top and bottom space around each icon and label as a pair, including in the practice wheel.

## Phase 2 checks on Quest

Run these after the timed tasks in a disposable project.

- Hold the Support stick up and open each shortcut. Confirm the shortcuts stay in VR and all nine tools still occupy their original sectors. Check the globe and cog beside Build at both menu sizes. Hold down for Layers, then switch directly between Layers, World, Build and References without letting go.
- Open each of the eight Build destinations. From a numeric keypad, cancel an edit and check the original value and panel. At the top of each destination, choose **‹ Build**. Check that navigation alone leaves the model unchanged.
- Choose **Build → Enclosure**. Check the controls appear on the second selection. Test preview and cancellation before applying a draft, then verify Undo after applying. Check **Basic shapes** and **Array & repeat** with an editable shape selected.
- Start a distance measurement. Release the stick while holding the trigger and verify the first point needs a fresh press. Repeat with **Assembly & fit → Check fit** and pick two different parts. In **Visual inspection**, keep holding the stick and probe beside the panel. Check that closing the menu with the trigger held leaves the brush idle until a new press.
- Verify **World → Lighting** still reaches the three-point rig. Open **Project**, read the exit notice beside **My Shapes**, and release the stick. Verify VR continues. Reopen Project and deliberately choose My Shapes. Expect one exit and one library opening in the browser.

## Phase 4 checks on Quest

Start with no favourite for the six timed tasks. Afterwards, ask “How would you get back to Lighting more quickly next time?” Record whether the participant finds **Pin section** at the bottom right of the wheel or **Pin to wheel** inside Lighting. Record setup time separately from the next visit.

- Open the wheel again. **Lighting** should take one selection and leave the lights unchanged. Return to the wheel, switch brushes and verify **Options** in the lower row follows the current tool. Release the stick inside a favourite to check it closes normally.
- In Lighting, choose **Change favourite → Layer options** with Base selected. Select Lid in Layers. Open the pin and check the name reads Lid. Repeat with a group while Lid is still the active layer. Verify lock and visibility restrictions, including those inherited from a parent.
- Start a rename through the pin, then change the selection or switch projects before saving. Expect the layer list with no pending edit. Reopen the pin and check the new selection. Count any edit to the previous target as a failure.
- Try **Build → Measure → Pin to wheel**. Check the shortcut stays in the same place and opens Measure without placing a point. Try an unavailable favourite and check the explanation and replacement route. Choose **Change favourite → Remove pin** and look for **Pin section** again.
- Check the favourite survives a project switch and a reload in the same headset browser profile. With site storage blocked, verify the choice still works while the page stays open.

## Phase 5 checks on Quest

- With Clay active, aim at Smooth. Expect an immediate white outline and a soft fill spreading inside Smooth over 145 ms. Clay keeps its heavier mint outline without a tick until selection. Move your hand across each target. The panel, icons, labels and hit areas should stay still.
- Sweep across several tools, press as soon as you reach one and hold the trigger. Expect exactly one selection. Repeat with a favourite and a panel control. Check that moving away, closing the menu or losing tracking clears the highlight immediately. Watch for missed presses, accidental strokes or a trail across controls.
- Open pinned **Layer options** on a locked layer. Aim at a disabled action. Check the reason stays readable and the action stays disabled without a fill animation. Scroll Layers and check the highlight stays inside the visible part of each row, clear of nearby labels and controls.
- Repeat with reduced motion. Expect the final fill immediately. Compare frame intervals during matching fast sweeps and record missed targets in both runs. On an unchanged panel, record `XRMenuView.paintCount` once the fill settles and again after five seconds of steady aim. Expect no additional paints. Prefer instant feedback if motion impairs aim or adds sustained frame cost.

In the web preview, compare **Soft** and **Instant** with the pointer. Check that a single tap selects immediately and that the text controls work with Tab, Enter and Space.

## Keeping icons aligned

Use [drawVRIconLabel](../src/xr-ui-style.ts) for an icon above a caption. It centres both together and reserves a second line only when the caption wraps. Keep icon-only shortcuts centred on their hit rectangles. Draw new [menu symbols](../src/xr-menu-view.ts) around the origin in a 60 × 60 box, including the stroke. Keep the shared anchor fixed when adjusting an individual drawing.

The wheel, guided practice and Controller tips share [tool contours](../src/xr-tool-icons.ts). Keep the silhouettes fixed under both Soft and Instant feedback. Run `npm test -- xr-ui-design` to check the matching canvas and SVG paths, caption wrapping, equal padding and shortcut centres.

### Icon review

- Before showing the labels, ask what each tool will do. Record guesses for Move and Transform separately, then check whether the captions resolve any confusion. Compare the five sculpting symbols in Controller tips at 18 px with the wheel.
- At both menu sizes, check the wheel and practice captions, all eleven lower controls including the pin. Aim across them with Soft and Instant feedback and check that the artwork stays in place.
- In Project Library, open a saved project’s details. Check for one back arrow beside Library and a bin beside Delete. Choose Delete, cancel, then return to Library.
- Lock a group, then a parent layer. Compare each inherited lock with a direct lock. Aim at the disabled lock and check that the hint identifies the parent to unlock first. With duplicate names, expect a general instruction.

## Session record

Session … · Build/revision … · Headset/browser … · Environment … · Tool hand … · Size … · Hints … · Guide … · Reduced motion …

Prior exposure … · First opening … · Practice …

| Task | First outcome / seconds | Repeat outcome / seconds | First choice, detours, misses, accidental closes, help or discomfort |
| --- | --- | --- | --- |
| Brush | | | |
| Strength | | | |
| Layers | | | |
| Rename | | | |
| Lighting | | | |
| Enclosure | | | |

Compare unassisted completions and times by task. Keep repeats separate. Use people new to each build for first-use comparisons. A second build tried by the same person counts as prior exposure.
