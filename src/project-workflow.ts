import { clayCreationOptions, newClayVolume } from "./clay-volume";
import { createBaseProject } from "./layers";
import { type ProjectSettings, saveSculptProject } from "./project";
/** Use the same native validation/publication route as Open, retaining the old project on failure. */
export function newProjectData(
  resolution: number,
  contents: string,
  settings: ProjectSettings,
): ArrayBuffer {
  if (![64, 128, 192].includes(resolution)) throw new Error("Invalid new project options.");
  const { empty, backend } = clayCreationOptions(contents);
  const volume = newClayVolume(resolution, empty, backend);
  return saveSculptProject(createBaseProject(volume, { ...settings, mode: "add" }));
}
/** Browser pickers need a fresh user gesture after session exit. Focus, never synthesize that gesture. */
export async function leaveForProject(
  session: { exit: () => Promise<void>; state: string },
  ready: () => boolean,
  show: () => void,
): Promise<void> {
  await session.exit();
  if (session.state !== "ready" || !ready())
    throw new Error("Project action cancelled: exit XR and finish the current edit first.");
  show();
}

export type OpenRequest =
  | { source: "file"; data?: ArrayBuffer }
  | { source: "library"; data: ArrayBuffer }
  | { source: "recovery"; data: ArrayBuffer; projectId: string };

/** Library and recovery already confirm replacement in their own dialogs. */
export function confirmProjectReplacement(
  source: OpenRequest["source"],
  browser: { readonly dirty: boolean; port: { pristine?(): boolean } },
  confirm: () => boolean,
) {
  return source !== "file" || !browser.dirty || !!browser.port.pristine?.() || confirm();
}

type ProjectAction = import("./xr-world-menu").ProjectAction;

const desktopTargets = {
  new: "new-project",
  open: "open-project",
  save: "save-project",
  export: "open-export",
  print: "open-export",
  recover: "restore-recovery",
  shapes: "personal-shapes",
} satisfies Record<ProjectAction, string>;

/** File pickers and destructive actions need a fresh gesture on the desktop. */
export function showProjectAction(
  action: ProjectAction,
  desktop: {
    target(id: string): Pick<HTMLElement, "scrollIntoView" | "focus" | "click">;
    selectFormat(format: "stl" | "glb"): void;
    showShapes(): void;
    showCheckpoints(): void;
    message(text: string): void;
  },
) {
  const target = desktop.target(desktopTargets[action]);
  if (action === "print" || action === "export")
    desktop.selectFormat(action === "print" ? "stl" : "glb");
  if (action === "shapes") desktop.showShapes();
  if (action === "recover") desktop.showCheckpoints();
  target.scrollIntoView({ block: "center" });
  target.focus();
  desktop.message(
    `Continue ${action === "recover" ? "recovery" : action} in the browser panel. Use Enter Studio / Passthrough when ready.`,
  );
  if (action === "new" || action === "print" || action === "export" || action === "shapes")
    target.click();
}
