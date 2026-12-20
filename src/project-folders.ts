import type { ProjectFile, ProjectHandle } from "./project-files";

export type Directory = FileSystemDirectoryHandle & {
  requestPermission?(options: { mode: "readwrite" | "read" }): Promise<PermissionState>;
};
export type FolderTarget = { directory: Directory; name: string };
export type Attachment = { name: string; data: Blob };

export async function grant(handle: Directory | ProjectHandle, mode: "readwrite" | "read") {
  if (handle.requestPermission && (await handle.requestPermission({ mode })) !== "granted")
    throw new Error("File access denied. Reopen the file or choose another location.");
}

// Serialise same-origin writers across app windows. The document stream also
// checks for external changes before publishing the new revision.
export async function folderWrite<T>(action: () => Promise<T>): Promise<T> {
  return globalThis.navigator?.locks
    ? await navigator.locks.request("centra-sculpt:folder-write", action)
    : action();
}

export async function listFiles(directory: Directory, match: (name: string) => boolean) {
  const entries = [];
  for await (const handle of (
    directory as Directory & { values(): AsyncIterable<FileSystemHandle> }
  ).values()) {
    if (handle.kind === "file" && match(handle.name)) entries.push(handle as ProjectHandle);
  }
  return entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

async function lookup(directory: Directory, name: string) {
  try {
    return await directory.getFileHandle(name);
  } catch (error) {
    if (error instanceof DOMException && error.name === "NotFoundError") return;
    throw error;
  }
}
export async function newDocument(target: FolderTarget) {
  if (await lookup(target.directory, target.name))
    throw new Error("That project already exists. Open it from the folder or use a new name.");
  const handle = await target.directory.getFileHandle(target.name, { create: true });
  if ((await handle.getFile()).size) throw new Error("A file already exists with that name.");
  return handle;
}

async function writeNew(directory: Directory, name: string, data: Blob) {
  const handle = await newDocument({ directory, name });
  const options = { keepExistingData: false, mode: "exclusive" };
  const stream = await handle.createWritable(options);
  try {
    if ((await handle.getFile()).size) throw new Error("Destination changed during save.");
    await stream.write(data);
    await stream.close();
  } catch (error) {
    await stream.abort().catch(() => {});
    throw error;
  }
  if ((await handle.getFile()).size !== data.size) throw new Error("Incomplete copy on disk.");
}

const prefix = (name: string) => name.slice(0, -5) + "-v";
export async function versions(directory: Directory, name: string) {
  let folder: Directory;
  try {
    folder = await directory.getDirectoryHandle("Versions");
  } catch (error) {
    if (error instanceof DOMException && error.name === "NotFoundError") return [];
    throw error;
  }
  const start = prefix(name);
  return (
    await listFiles(
      folder,
      (n) => n.startsWith(start) && /^\d{4,9}\.form$/.test(n.slice(start.length)),
    )
  ).reverse();
}

export async function keepVersion(directory: Directory, file: File) {
  const folder = await directory.getDirectoryHandle("Versions", { create: true });
  const [latest] = await versions(directory, file.name);
  const start = prefix(file.name);
  const number = latest ? Number(latest.name.slice(start.length, -5)) + 1 : 1;
  if (number > 999999999) throw new Error("No version numbers available.");
  const name = start + String(number).padStart(4, "0") + ".form";
  await writeNew(folder, name, file);
  return name;
}

export function safeStem(name: string) {
  return (
    name
      .normalize()
      .replace(/[\p{Cc}\\/:*?"<>|]/gu, "-")
      .replace(/^[. ]+|[. ]+$/g, "")
      .slice(0, 60) || "Untitled"
  );
}

export async function saveAttachments(
  directory: Directory,
  subfolder: "Exports" | "References" | "Previews" | null,
  entries: Attachment[],
  current: () => boolean,
) {
  await grant(directory, "readwrite");
  return folderWrite(async () => {
    const folder = subfolder
      ? await directory.getDirectoryHandle(subfolder, { create: true })
      : directory;
    const saved = [];
    for (const { name, data } of entries) {
      const dot = name.lastIndexOf(".");
      const stem = safeStem(name.slice(0, dot));
      const extension = name.slice(dot).toLowerCase();
      if (!/^\.(stl|glb|3mf|json|webp|png|jpg|jpeg)$/.test(extension))
        throw new Error("Unsupported export type.");
      let next = stem + extension;
      let number = 1;
      while (await lookup(folder, next)) next = stem + "-" + ++number + extension;
      if (!current()) throw new Error("Source changed. Prepare the files again.");
      await writeNew(folder, next, data);
      saved.push(next);
    }
    return saved;
  });
}

export type RecentFile = { handle: ProjectHandle; directory?: Directory; opened: number };
export async function addRecent(list: RecentFile[], file: ProjectFile) {
  if (!file.handle) return list;
  const next: RecentFile[] = [
    { handle: file.handle, directory: file.directory, opened: Date.now() },
  ];
  for (const item of list) {
    if (await file.handle.isSameEntry(item.handle).catch(() => false)) {
      // A plain Open With launch supplies only the file handle. Preserve the
      // previous folder shortcut for the next explicit Open Recent.
      next[0].directory ??= item.directory;
    } else next.push(item);
    if (next.length >= 8) break;
  }
  return next;
}
