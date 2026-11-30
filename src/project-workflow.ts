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
