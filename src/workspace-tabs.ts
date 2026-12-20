export type Workspace = "sculpt" | "build" | "studio";

/** Each editor and the UI reference mount one switcher with three matching tool stacks. */
export function createWorkspaceTabs() {
  const element = document.createElement("div");
  element.className = "workspace-tabs";
  element.setAttribute("role", "group");
  element.setAttribute("aria-label", "Workspace");
  element.innerHTML = `
    <button type="button" id="sculpt-layout" aria-controls="sculpt-tools">Sculpt</button>
    <button type="button" id="build-layout" aria-controls="sidebar-tools">Build</button>
    <button type="button" id="studio-layout" aria-controls="studio-tools">Settings</button>`;
  const sculpt = element.querySelector<HTMLButtonElement>("#sculpt-layout")!;
  const build = element.querySelector<HTMLButtonElement>("#build-layout")!;
  const studio = element.querySelector<HTMLButtonElement>("#studio-layout")!;
  const buttons = { sculpt, build, studio };
  function toolsFor(name: Workspace) {
    const button = buttons[name];
    const id = button.getAttribute("aria-controls");
    const stack = id && document.getElementById(id);
    if (!stack) throw new Error(`Missing tool group for ${button.id}`);
    return stack;
  }
  function select(current: Workspace) {
    for (const name of Object.keys(buttons) as Workspace[]) {
      buttons[name].setAttribute("aria-pressed", String(name === current));
      toolsFor(name).hidden = name !== current;
    }
  }
  return { element, buttons, toolsFor, select };
}
