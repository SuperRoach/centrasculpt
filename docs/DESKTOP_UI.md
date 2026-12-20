# Centra Desktop UI Standard

Use this name in a brief or code review. For example, “Follow the Centra Desktop UI Standard. Put the new tool in Build and use a tool panel with a nested Advanced section.”

**[Interactive examples](desktop-ui.html)** · Run `npm run dev` and open `/docs/desktop-ui.html` on the URL Vite prints. The examples use the editor’s components and styles. They run without opening a project. Use an anchor such as `#navigation`, `#panels` or `#menus` to share a pattern.

[![Desktop editor showing workspace navigation, camera toolbar, Layers and current tool](../read-the-docs-pls/screenshots/workspace.png)](../read-the-docs-pls/screenshots/workspace.png)

## Where does it go?

| User intent | Placement | Pattern |
| --- | --- | --- |
| Work on clay or a surface | Sculpt | Brush first, then settings and related tools |
| Construct, measure or import | Build | One [tool panel](#tool-panels) per task |
| Change the environment or preferences | Settings | [Tool panel](#tool-panels) with a short title |
| Change angle, shading or framing | Upper left of the canvas | [Icon button or menu](#view-menus) |
| Inspect the object hierarchy | Upper right of the canvas | [Layers](#layers) opens toward the right edge |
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

### View menus

Keep the toolbar compact. An icon alone runs a command. A down arrow opens choices. When there is a common default, give it a separate button and arrow, as in Fit all. Use words in the open menu, a check for the current option and a shortcut hint where available. Keep the period shortcut for Fit selected.

Use [viewIcon and bindDisclosure](../src/view-controls.ts) inside the camera bar. Supply a meaningful accessible name and a matching hover and focus hint. Use unique IDs. The binding handles focus, arrows, Home, End, Escape and outside clicks. Attach the command handlers to the choices. Update `aria-pressed` from editor state for persistent settings.

```ts
import { bindDisclosure, viewIcon } from "./view-controls";

const trigger = document.createElement("button");
trigger.type = "button";
trigger.setAttribute("aria-label", "View presets");
trigger.dataset.hint = "View presets";
trigger.setAttribute("aria-controls", "view-presets");
trigger.setAttribute("aria-expanded", "false");
trigger.innerHTML = viewIcon("view") + viewIcon("down");
const choices = document.createElement("div");
choices.id = "view-presets";
choices.className = "view-popup";
choices.hidden = true;
choices.innerHTML = '<button type="button">Front</button>';
document.querySelector(".camera-bar")!.append(trigger, choices);
bindDisclosure(trigger);
```

### Layers

A panel toggle belongs on the edge where the panel opens. Use the same button for the closed icon and open heading. Set `aria-controls` to the panel ID and keep `aria-expanded` synchronized. On small screens provide a visible close button and return focus to the trigger. Build remembers its own Layers choice. Reuse [the existing toggle](../src/sculpt-workspace.ts) for a shortcut.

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

Use a verb and a specific object. A primary action has a solid fill. Ordinary buttons handle secondary actions. Reserve `danger` for destructive confirmation. Use an ellipsis when more input follows. Disable unavailable actions and explain the reason nearby. The [project menu](../src/ui.ts) uses a native popover with text commands. The same pattern appears on the logo of the live reference. Use a button to run a command and a link to navigate. Close the popover after a choice. Add commands to the existing project menu and connect them in [main.ts](../src/main.ts). The following shows the structure in isolation.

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

- Use the shared styles in [style.css](../src/style.css), [tool-panels.css](../src/tool-panels.css) and [view-controls.css](../src/view-controls.css). DM Sans is the control face. Space Grotesk is for headings. Let the component supply its colour, spacing, hover, focus and disabled states.
- Desktop tool stacks use an 8 px gap, 12 px corners, a 50 px minimum heading and a 32 px icon tile. View icons use 18 px line art in a 24-unit view box. On coarse pointers, allow 44 px for touch controls. Use existing icons before adding another.
- Use a native button for a command, `aria-pressed` for a persistent choice and `aria-expanded` for a controlled panel. Hide decorative SVGs from assistive technology. Leave native summaries in charge of disclosure. Make states understandable without colour or hover.
- Check 1366, 800, 390 and 320 px widths, with Layers open and closed. Check keyboard focus, Enter, Space, Escape, touch and reduced motion. A hidden workspace must release the pointer. Returning to Sculpt restores the brush.
- Run `npm run test:quick` and `npm run check`. For a workspace change, run `npm run test:studio:browser` after building. For a shared pattern, run `npm run test:ui` and update its example here. Keep the [headset menu guidance](PHASE_4_VR_MENU_REDESIGN.md) separate.
