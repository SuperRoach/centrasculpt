import type { ProjectFile } from "./project-files";
import { addRecent, type RecentFile } from "./project-folders";

// Only handles go in this store. Opening a recent document always re-reads
// the current bytes and checks access in the opening user gesture.
async function access<T>(action: (store: IDBObjectStore) => IDBRequest<T>, write = false) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("centra-sculpt-recent-files", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("recents");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction("recents", write ? "readwrite" : "readonly");
      const request = action(transaction.objectStore("recents"));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

export async function recentFiles(): Promise<RecentFile[]> {
  return (await access((store) => store.get("files"))) ?? [];
}

export function updateRecents(file?: ProjectFile) {
  const update = async () => {
    const list = file ? await addRecent(await recentFiles(), file) : [];
    await access((store) => store.put(list, "files"), true);
  };
  return navigator.locks ? navigator.locks.request("centra-sculpt:recents", update) : update();
}
