/// <reference lib="webworker" />
import { readSparsePages, SDF_PAGE_WORDS } from "./project-sparse-pages";
import type { PageCheckpoint, PageRecord, PageRequest, PageScope } from "./sparse-page-checkpoint";
import { MAX_SDF_PAGES, SDF_PAGE_SAMPLES, sparsePageCoordinates } from "./sparse-sdf";

const worker = self as unknown as DedicatedWorkerGlobalScope;
const jobs = new Map<number, AbortController>();
const recordBytes = SDF_PAGE_WORDS * 4;
const manifestLimit = 4 * 1024 ** 2;

async function digest(buffer: ArrayBuffer): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
async function directory(root: FileSystemDirectoryHandle, scope: PageScope) {
  if (
    ![scope.projectId, scope.layerId].every((id) => /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(id))
  )
    throw new Error("Invalid sparse page scope.");
  const base = await root.getDirectoryHandle("centra-sparse-pages-v1", { create: true });
  const project = await base.getDirectoryHandle(encodeURIComponent(scope.projectId), {
    create: true,
  });
  return project.getDirectoryHandle(encodeURIComponent(scope.layerId), { create: true });
}
async function file(dir: FileSystemDirectoryHandle, name: string, maxBytes: number) {
  const data = await (await dir.getFileHandle(name)).getFile();
  if (data.size > maxBytes) throw new Error("Sparse checkpoint file exceeds its size limit.");
  return data.arrayBuffer();
}
function filePrefix(id: number): string {
  return sparsePageCoordinates(id).join("_");
}
function decode(scope: PageScope, id: number, bytes: ArrayBuffer): Float32Array {
  if (bytes.byteLength !== recordBytes) throw new Error("Invalid sparse page record length.");
  const { pages } = readSparsePages(
    new DataView(bytes),
    0,
    { defaultValue: scope.defaultValue, pageCount: 1 },
    scope.latticeMin,
    scope.dimensions,
  );
  const values = pages.get(id);
  if (!values) throw new Error("Wrong signed address in sparse page record.");
  return values;
}
async function readRecord(dir: FileSystemDirectoryHandle, scope: PageScope, record: PageRecord) {
  const bytes = await file(dir, record.file, recordBytes);
  if ((await digest(bytes)) !== record.digest) throw new Error("Sparse page checksum mismatch.");
  const values = decode(scope, record.id, bytes);
  if (values.some((v) => v < 0) !== record.negative)
    throw new Error("Sparse page occupancy mismatch.");
  return values;
}
function parseManifest(scope: PageScope, bytes: ArrayBuffer, slot: number): PageCheckpoint {
  const {
    schema,
    scope: stored,
    sequence,
    token,
    records,
    library,
  } = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  if (
    schema !== 1 ||
    stored?.projectId !== scope.projectId ||
    stored.layerId !== scope.layerId ||
    stored.defaultValue !== scope.defaultValue ||
    JSON.stringify(stored.latticeMin) !== JSON.stringify(scope.latticeMin) ||
    JSON.stringify(stored.dimensions) !== JSON.stringify(scope.dimensions) ||
    !Number.isSafeInteger(sequence) ||
    sequence < 1 ||
    sequence % 2 !== slot ||
    typeof token !== "string" ||
    !/^[a-f0-9-]{36}$/.test(token) ||
    !Array.isArray(records) ||
    records.length > MAX_SDF_PAGES ||
    (library !== undefined &&
      (!library ||
        !Number.isSafeInteger(library.revision) ||
        library.revision < 1 ||
        typeof library.writeToken !== "string" ||
        !/^[a-f0-9-]{36}$/.test(library.writeToken)))
  )
    throw new Error("Invalid sparse checkpoint manifest.");
  let previous = -1;
  for (const { id, file, digest, negative } of records) {
    if (
      !Number.isSafeInteger(id) ||
      id <= previous ||
      !new RegExp(`^${filePrefix(id)}_[a-f0-9-]{36}\\.page$`).test(file) ||
      typeof digest !== "string" ||
      !/^[a-f0-9]{64}$/.test(digest) ||
      typeof negative !== "boolean"
    )
      throw new Error("Invalid sparse checkpoint record.");
    previous = id;
  }
  return { sequence, token, records, library };
}
async function readCheckpoint(
  dir: FileSystemDirectoryHandle,
  scope: PageScope,
  signal: AbortSignal,
) {
  const candidates: PageCheckpoint[] = [];
  let damaged = false;
  for (const slot of [0, 1]) {
    try {
      const bytes = await file(dir, `checkpoint-${slot}.json`, manifestLimit);
      if (!bytes.byteLength) continue; // Initial create before the first swap.
      const raw = new Uint8Array(bytes);
      const payload = bytes.slice(64);
      if (new TextDecoder().decode(raw.subarray(0, 64)) !== (await digest(payload)))
        throw new Error("Sparse checkpoint manifest checksum mismatch.");
      candidates.push(parseManifest(scope, payload, slot));
    } catch (error) {
      if (!(error instanceof DOMException) || error.name !== "NotFoundError") damaged = true;
    }
  }
  candidates.sort((a, b) => b.sequence - a.sequence);
  for (const checkpoint of candidates) {
    try {
      for (const record of checkpoint.records) {
        signal.throwIfAborted();
        await readRecord(dir, scope, record);
      }
      return { checkpoint, recovered: damaged };
    } catch {
      signal.throwIfAborted();
      damaged = true;
    }
  }
  if (damaged)
    throw new Error(
      "No valid sparse checkpoint remains. Open a portable .form in the regular editor.",
    );
  return {};
}

// A live workspace can read an older root even after both slots advance.
// Web Locks release this lease automatically when its worker terminates.
const sessionId = crypto.randomUUID();
const sessions = new Map<string, Promise<void>>();
function holdReaderLease(namespace: string): Promise<void> {
  const previous = sessions.get(namespace);
  if (previous) return previous;
  const acquired = new Promise<void>((resolve, reject) => {
    void navigator.locks
      .request(`${namespace}:reader:${sessionId}`, () => {
        resolve();
        return new Promise<void>(() => {});
      })
      .catch(reject);
  });
  sessions.set(namespace, acquired);
  return acquired;
}

async function collectRecords(
  dir: FileSystemDirectoryHandle,
  namespace: string,
  current: PageCheckpoint,
  previous?: PageCheckpoint,
): Promise<void> {
  const locks = await navigator.locks.query();
  if (
    locks.held?.some(
      ({ name }) =>
        name?.startsWith(`${namespace}:reader:`) && name !== `${namespace}:reader:${sessionId}`,
    )
  )
    return;
  const keep = new Set([...current.records, ...(previous?.records ?? [])].map(({ file }) => file));
  // TypeScript's DOM declarations omit OPFS directory iteration.
  const iterable = dir as FileSystemDirectoryHandle & AsyncIterable<[string, FileSystemHandle]>;
  for await (const [name, entry] of iterable) {
    if (
      entry.kind === "file" &&
      /^-?\d+_-?\d+_-?\d+_[a-f0-9-]{36}\.page$/.test(name) &&
      !keep.has(name)
    )
      await dir.removeEntry(name);
  }
}

async function requestPage(request: PageRequest, signal: AbortSignal) {
  let root: FileSystemDirectoryHandle;
  try {
    root = await navigator.storage.getDirectory();
    if (
      !navigator.locks ||
      !globalThis.FileSystemFileHandle?.prototype.createSyncAccessHandle ||
      !globalThis.FileSystemFileHandle?.prototype.createWritable
    )
      throw new Error("Required OPFS APIs are unavailable.");
  } catch (error) {
    if (request.kind === "open") return { available: false };
    throw error;
  }
  const { scope } = request;
  const dir = await directory(root, scope);
  const namespace = JSON.stringify([scope.projectId, scope.layerId]);
  if (request.kind === "read") {
    return navigator.locks.request(namespace, { mode: "shared" }, async () => {
      const pages: Float32Array[] = [];
      for (let i = 0; i < request.records.length; i += 8) {
        const batch = await Promise.allSettled(
          request.records.slice(i, i + 8).map((record) => readRecord(dir, scope, record)),
        );
        for (const result of batch) {
          if (result.status === "rejected") throw result.reason;
          pages.push(result.value);
        }
      }
      return pages;
    });
  }
  return navigator.locks.request(namespace, async () => {
    const current = await readCheckpoint(dir, scope, signal);
    await holdReaderLease(namespace);
    if (request.kind === "open") return { available: true, ...current };
    if (current.checkpoint?.token !== request.parent)
      throw new Error("Sparse checkpoint changed in another tab. Download your edits and reopen.");
    const sequence = (current.checkpoint?.sequence ?? 0) + 1;
    const token = crypto.randomUUID();
    const records = new Map(current.checkpoint?.records.map((record) => [record.id, record]));
    const staged: string[] = [];
    try {
      for (const { id, values } of request.changes) {
        signal.throwIfAborted();
        if (values.length !== SDF_PAGE_SAMPLES) throw new Error("Invalid sparse page size.");
        const bytes = new ArrayBuffer(recordBytes);
        const view = new DataView(bytes);
        sparsePageCoordinates(id).forEach((coordinate, a) => {
          view.setInt32(a * 4, coordinate, true);
        });
        values.forEach((value, index) => {
          view.setFloat32(12 + index * 4, value, true);
        });
        const name = `${filePrefix(id)}_${token}.page`;
        const record = {
          id,
          file: name,
          digest: await digest(bytes),
          negative: values.some((v) => v < 0),
        };
        const handle = await dir.getFileHandle(name, { create: true });
        staged.push(name);
        const access = await handle.createSyncAccessHandle();
        try {
          if (access.write(bytes, { at: 0 }) !== recordBytes)
            throw new Error("Incomplete sparse page write.");
          access.flush();
        } finally {
          access.close();
        }
        await readRecord(dir, scope, record);
        records.set(id, record);
      }
      const checkpoint = {
        sequence,
        token,
        library: request.library,
        records: [...records.values()].sort((a, b) => a.id - b.id),
      };
      const manifest = new TextEncoder().encode(
        JSON.stringify({ schema: 1, scope, ...checkpoint }),
      );
      if (manifest.byteLength + 64 > manifestLimit)
        throw new Error("Sparse checkpoint manifest exceeds its size limit.");
      parseManifest(scope, manifest.buffer, sequence % 2);
      const encoded = new Uint8Array(64 + manifest.byteLength);
      encoded.set(new TextEncoder().encode(await digest(manifest.buffer)));
      encoded.set(manifest, 64);
      signal.throwIfAborted();
      // OPFS creates a swap file and only replaces the slot on successful close.
      const handle = await dir.getFileHandle(`checkpoint-${sequence % 2}.json`, { create: true });
      const writable = await handle.createWritable();
      let publishing = false;
      try {
        await writable.write(encoded);
        signal.throwIfAborted();
        publishing = true;
        await writable.close();
      } catch (error) {
        await writable.abort().catch(() => {});
        // Keep staged files on an uncertain close outcome.
        if (publishing) staged.length = 0;
        throw error;
      }
      // Publication already succeeded. Cleanup must never turn it into a failed save.
      await collectRecords(dir, namespace, checkpoint, current.checkpoint).catch(() => {});
      return checkpoint;
    } catch (error) {
      for (const name of staged) await dir.removeEntry(name).catch(() => {});
      throw error;
    }
  });
}

worker.onmessage = async ({ data }) => {
  if ("abort" in data) {
    jobs.get(data.abort)?.abort();
    return;
  }
  const { id, request } = data as { id: number; request: PageRequest };
  const job = new AbortController();
  jobs.set(id, job);
  try {
    const result = await requestPage(request, job.signal);
    if (Array.isArray(result))
      worker.postMessage(
        { id, result },
        result.map((v) => v.buffer),
      );
    else worker.postMessage({ id, result });
  } catch (error) {
    worker.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  } finally {
    jobs.delete(id);
  }
};
