import {
  type Directory,
  type FolderTarget,
  folderWrite,
  grant,
  keepVersion,
  newDocument,
} from "./project-folders";
/** A disk association belongs only to the current document, never to a
 * recovery checkpoint, portable archive or another browser-library record. */
export type ProjectHandle = FileSystemFileHandle & {
  requestPermission?(options: { mode: "readwrite" | "read" }): Promise<PermissionState>;
};
export type ProjectFile = {
  name: string;
  handle?: ProjectHandle;
  directory?: Directory;
  size: number;
  lastModified: number;
  key: string;
};
export type SavePicker = (suggestedName: string) => Promise<ProjectHandle>;
export function projectFile(file: File, key: string, handle?: ProjectHandle): ProjectFile {
  const { name, size, lastModified } = file;
  return { name, size, lastModified, key, handle };
}
export function assertProjectName(name: string) {
  if (!/\.form$/i.test(name)) throw new Error("Choose a Centra Sculpt project ending in .form.");
}
export function suggestedProjectName(name: string) {
  const safe = name
    .trim()
    .replace(/[\\/:*?"<>|]/g, "-")
    .replace(/\.form$/i, "");
  return (safe || "Untitled") + ".form";
}

function assertUnchanged(previous: ProjectFile, current: File) {
  if (current.size !== previous.size || current.lastModified !== previous.lastModified)
    throw new Error("This file changed on disk. Use Save As to keep both versions.");
}

/** Picker and permission prompts must start inside the original user gesture.
 * A writable stream stages bytes until close. Do not publish a new binding or
 * clean revision until that commit completes. */
export async function writeProjectFile(
  existing: ProjectFile | undefined,
  choose: SavePicker | undefined,
  name: string,
  key: string,
  encode: () => Promise<ArrayBuffer>,
  current: () => boolean,
  targetFolder?: FolderTarget,
): Promise<ProjectFile> {
  const check = () => {
    if (!current()) throw new Error("Project changed while saving. Save again.");
  };
  if (targetFolder) {
    const { directory } = targetFolder;
    await grant(directory, "readwrite");
    assertProjectName(targetFolder.name);
    check();
    const bytes = await encode();
    return folderWrite(async () => {
      check();
      const handle = await newDocument(targetFolder);
      const target = await handle.getFile();
      if (target.size) throw new Error("Destination changed. Choose another name.");
      const saved = await commitFile(handle, target, key, bytes, check);
      return { ...saved, directory };
    });
  }
  const handle = choose
    ? await choose(existing?.name ?? suggestedProjectName(name))
    : existing?.handle;
  if (!handle) throw new Error("Choose Save As to select a file.");
  assertProjectName(handle.name);
  if (!choose) {
    if (existing?.directory) await grant(existing.directory, "readwrite");
    else if (
      handle.requestPermission &&
      (await handle.requestPermission({ mode: "readwrite" })) !== "granted"
    )
      throw new Error("Write access denied. Use Save As to choose another file.");
  }
  const same =
    existing?.handle && (existing.handle === handle || (await handle.isSameEntry(existing.handle)));
  const target = await handle.getFile();
  if (same) assertUnchanged(existing, target);
  const directory = same ? existing.directory : undefined;
  check();
  const bytes = await encode();
  check();
  const commit = () => commitFile(handle, target, key, bytes, check, directory);
  return directory ? folderWrite(commit) : commit();
}

async function commitFile(
  handle: ProjectHandle,
  target: File,
  key: string,
  bytes: ArrayBuffer,
  check: () => void,
  directory?: Directory,
) {
  check();
  const before = projectFile(target, key, handle);
  const options = { keepExistingData: false, mode: "exclusive" };
  const stream = await handle.createWritable(options);
  try {
    assertUnchanged(before, await handle.getFile());
    check();
    if (directory) {
      try {
        await keepVersion(directory, target);
      } catch (error) {
        throw new Error(
          "Previous version could not be saved. Original kept. " +
            (error instanceof Error ? error.message : String(error)),
        );
      }
      check();
    }
    await stream.write(bytes);
    assertUnchanged(before, await handle.getFile());
    check();
    await stream.close();
  } catch (error) {
    await stream.abort().catch(() => {});
    throw error;
  }
  const written = await handle.getFile();
  if (written.size !== bytes.byteLength)
    throw new Error("The saved file size changed. Check the file and use Save As.");
  return { ...projectFile(written, key, handle), directory };
}
