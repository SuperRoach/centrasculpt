# Pliant Desktop UI Standard

Use this name in a brief or code review. For example, “Follow the Pliant Desktop UI Standard. Put the new tool in Build and use a tool panel with a nested Advanced section.”

**[Interactive examples](desktop-ui.html)** · Run `npm run dev` and open `/docs/desktop-ui.html` on the URL Vite prints. The examples use the editor’s components and styles. They run without opening a project. Use an anchor such as `#navigation`, `#panels` or `#menus` to share a pattern.

[![Desktop editor showing workspace navigation, camera toolbar, Layers and current tool](../read-the-docs-pls/screenshots/workspace.png)](../read-the-docs-pls/screenshots/workspace.png)

## Brand and activity

Open the [Pliant brand guide](brand.html) directly in your browser to try the logo, switch backgrounds, test loading and download artwork. The product name is **Pliant**. Use **3D sculpting in your browser and VR** as the short description.

Use `markSvg` from [pliant-mark.js](../src/pliant-mark.js) for the symbol. Call `bindMark(svg)` once on a persistent, interactive mark. Keep the text, pointer target and dropdown indicator still. The project menu stays a native button named “Pliant project menu” even when only the symbol and arrow fit. For progress, reuse the [existing CSS](../src/pliant.css) and keep a text status alongside the animation. Reduced motion disables both pointer response and loading motion.

Edit the [guide template](brand.html.in) and run `npm run brand` with Playwright Chromium installed. This regenerates the tracked `docs/brand.html`, icons and sharing image. The standalone guide includes the fonts, motion code and downloads. The same command creates `work/Pliant Brand Guide.html` and `work/Pliant Brand Kit.zip` for sharing. Run `npm run test:brand:browser` after a production build to check the project menu and both the served and offline guide.

## Where does it go?

| User intent | Placement | Pattern |
| --- | --- | --- |
| Work on clay or a surface | Sculpt | Brush first, then settings and related tools |
| Construct, measure or import | Build | One [tool panel](#tool-panels) per task |
| Change the environment or preferences | Settings | [Tool panel](#tool-panels) with a short title |
| Change angle, shading or framing | Upper left of the canvas | [View menus](#view-menus) |
| Inspect the object hierarchy | Upper right of the canvas | [Layers](#layers) opens toward the right edge |
| Switch brush or transform a layer | Lower left of the canvas | [Fluid Interface](#fluid-interface) buttons above mesh details |
| Manage a project or undo an edit | Header | Project menu by the logo, [history](#history) beside it, Help and Save on the right |
| Report current state | Lower corners of the canvas | Mesh information on the left, active tool or paused state on the right |
| Finish a task | Within its panel or dialog | One [primary action](#actions), secondary choices alongside |

Give each tool one home. A shortcut elsewhere opens the same panel and preserves its values. Keep shared controls outside the workspace stacks. Give a new capability an existing home before adding navigation.

## Patterns

The examples assume the editor’s styles and a single `#app` root. Import paths are relative to `src/`. The [live page](desktop-ui.html) shows the same examples and lets you try the controls.

### Navigation

Use short text for Sculpt, Build and Settings. One button is pressed. Each button controls a single tool stack. The active workspace stays visible while scrolling. Keep keyboard order aligned with the visual order.

In the editor call the existing workspace’s `show()` method. It releases previews and handles focus. The following shows the underlying [switcher](../src/workspace-tabs.ts) for an isolated example with the three stacks already mounted. The Settings key is `studio`.

```ts
import { createWorkspaceTabs } from "./workspace-tabs";

const tabs = createWorkspaceTabs();
document.querySelector(".workspace-panel")!.prepend(tabs.element);
tabs.buttons.sculpt.onclick = () => tabs.select("sculpt");
tabs.buttons.build.onclick = () => tabs.select("build");
tabs.buttons.studio.onclick = () => tabs.select("studio");
tabs.select("sculpt");
```

### Tool panels

Start a primary tool with native `details` and a plain-text `summary`. The shared decorator adds a leading line icon, an optional one-line hint and a trailing chevron. The entire heading toggles. Nested options keep the small right-hand chevron and text. Place buttons and inputs inside the body.

For an editor tool, create the panel once inside its `.tool-stack` and register it in [mountToolPanels](../src/tool-panels.ts). Build uses the append order in that function. Use the helper directly for a standalone example. Choose a unique panel ID. If a tool captures the canvas, release its preview on close and on workspace changes in [sculpt-workspace.ts](../src/sculpt-workspace.ts).

```ts
import { decorateToolPanel } from "./tool-panels";

const panel = document.createElement("details");
panel.id = "dimensions";
panel.innerHTML = `<summary>Dimensions</summary>
  <p>Measure the selected object.</p>
  <details><summary>Advanced</summary><p>Use local axes.</p></details>`;
document.querySelector("#sidebar-tools")!.append(panel);
decorateToolPanel(panel, "measure", "Size and distances");
```

### Fluid Interface

When designing a canvas control, start by asking what happens when someone presses each part.

- **Join parts that do the same thing.** Use **Soft join** for the round icon, curved bridge and snug caption. All three belong to one native button with one tab stop. The cube and its angle both open the view menu. Fit all and its arrow need separate buttons because one frames the scene and the other opens choices.
- **Keep the target steady.** Draw the caption toward the icon on hover, keyboard focus or press. Keep the whole bridge clickable. Open a menu from its trigger and return focus there on Escape.
- **Fit the shape to the words.** Grow or shrink the capsule to the actual label width. Keep the type and icon at their natural size. Leave room for the longest choice and nearby actions. If space forces the caption to collapse, keep the current choice in the accessible name.
- **Respond immediately.** Update the action, accessible name and selection together. Motion helps the eye follow the change. A second choice continues from the visible width. With reduced motion, show the final state immediately. Use text or a check mark so the selection stays clear without movement or colour.

#### Reusing the controls

The camera and tool controls already handle caption changes. For a new caption, put a `.fluid-text` span inside `.fluid-caption` and call [`setFluidCaption(caption, label)`](../src/fluid-interface.ts). For a readout with several fields, update them together with [`resizeFluidLabel(surface, update)`](../src/fluid-interface.ts) when the content changes. Both use the shared 240 ms transition. Keep its timing and easing in the helper.

Try [Add and Layer · Move](desktop-ui.html#menus). Reuse [createViewportTools](../src/viewport-tools.ts) for the lower-left controls. The lower-right readout opens the same brush settings when available. Keep its button in `#viewport` beside the canvas. Let [syncViewportTools](../src/main.ts) supply the editor state. The live example uses local values so changing tools leaves projects untouched.

```html
<button type="button" id="active-tool" disabled><strong></strong><span></span></button>
```

#### View menus

The camera menu joins to its trigger and marks the current view with a check. Use the material samples and text together for shading. Keep the period shortcut for Fit selected.

Use the [camera bar](../src/view-controls.ts) in `#viewport`. Mount each group once and update it from the editor. For new choices reuse `viewIcon` and `bindDisclosure` for focus, arrow keys, Home, End, Escape and outside clicks. Keep the button name, hint and `aria-pressed` state synchronized.

```ts
import { cameraControls, mountCameraBar } from "./view-controls";
import { createViewportTools } from "./viewport-tools";

// The host includes the readout button. Supply the editor's command handlers.
const viewport = document.getElementById("viewport")!;
viewport.insertAdjacentHTML("afterbegin", cameraControls);
const syncCamera = mountCameraBar({ chooseView, fitAll, fitSelected, flip: flipView });
const tools = createViewportTools(viewport, chooseWorkspace, chooseLayer, brushSettings);
syncCamera(cameraView, flipped);
tools.sync(tool, mode, editable, busy, { colour, radius, strength, brush, size, layer, paused });
```

### Layers

A panel toggle belongs on the edge where the panel opens. The joined Layers button becomes the open heading. Set `aria-controls` to the panel ID and keep `aria-expanded` synchronized. On small screens provide a visible close button and return focus to the trigger. Build remembers its own Layers choice. Reuse [the existing toggle](../src/sculpt-workspace.ts) for a shortcut.

```ts
const layers = document.getElementById("toggle-layers")!;
if (layers.getAttribute("aria-expanded") !== "true") layers.click();
```

### History

Use the [shared Undo and Redo group](../src/view-controls.ts). Derive disabled states from the actual history. Camera moves, opening tools and panel switches leave history alone. Move the same controls alongside the workspace tabs at 920 px or narrower.

```ts
// In the editor, update the existing group from the model.
ui.history(layers.undoCount, layers.redoCount, busy);
```

### Actions

Use a verb and a specific object. A primary action has a solid fill. Ordinary buttons handle secondary actions. Reserve `danger` for destructive confirmation. Use an ellipsis when more input follows. Disable unavailable actions and explain the reason nearby. The [project menu](../src/ui.ts) uses a native popover with text commands. The same pattern appears on the logo of the live reference. Use a button to run a command and a link to navigate. Keep opening and saving visible. Put occasional actions inside the native More options disclosure and collapse it each time the menu opens. Close the popover after a choice. Add commands to the existing project menu and connect them in [main.ts](../src/main.ts). The following shows the structure in isolation.

```html
<button type="button" popovertarget="project-menu">Project ▾</button>
<div id="project-menu" popover>
  <button type="button">New project…</button>
  <button type="button">Save in browser</button>
</div>
```

For a dialog footer, keep the main action last.

```html
<div class="dialog-actions">
  <button type="button">Cancel</button>
  <button type="button" class="primary-action">Create copy</button>
</div>
```

## Visual and interaction checks

- Load [style.css](../src/style.css), [tool-panels.css](../src/tool-panels.css), [fluid-interface.css](../src/fluid-interface.css) and [view-controls.css](../src/view-controls.css) in that order. DM Sans is the control face. Space Grotesk is for headings. Let the component supply its colour, spacing, hover, focus and disabled states.
- Desktop tool stacks use an 8 px gap, 12 px corners, a 50 px minimum heading and a 32 px icon tile. View icons use a 24-unit view box. Give touch controls at least 44 px in each direction. Check that the icon, join and caption activate the same button. Use existing icons before adding another.
- Use a native button for a command, `aria-pressed` for a persistent choice and `aria-expanded` for a controlled panel. Hide decorative SVGs from assistive technology. Leave native summaries in charge of disclosure. Make states understandable without colour or hover.
- In the [Fluid Interface example](desktop-ui.html#menus), switch **Top → Perspective → Top** and **Add → Subtract → Add**. Try reversing mid-transition. Check for jumps, clipped text and overlapping targets. Repeat with reduced motion and confirm the same choices work immediately.
- Check 1366, 800, 390 and 320 px widths, with Layers open and closed. Check keyboard focus, Enter, Space, Escape, touch and reduced motion. A hidden workspace must release the pointer. Returning to Sculpt restores the brush.
- Run `npm run test:quick` and `npm run check`. For a workspace change, run `npm run test:studio:browser` after building. For a shared pattern, run `npm run test:ui` and update its example here. Keep the [headset menu guidance](PHASE_4_VR_MENU_REDESIGN.md) separate.
