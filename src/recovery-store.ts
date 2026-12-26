import { MAX_PROJECT_BYTES } from "./project";
export const RECOVERY_FORMAT = 1,
  RECOVERY_COUNT = 3,
  RECOVERY_BYTES = 96 * 1024 ** 2;
export type RecoveryRecord = {
  id: string;
  format: number;
  projectId: string;
  projectName: string;
  createdAt: number;
  revision: string;
  bytes: number;
  checksum: number;
  order?: number;
  /** Explicitly kept drafts stay outside the rolling autosave window. */
  kept?: true;
};
export interface RecoveryStore {
  list(): Promise<RecoveryRecord[]>;
  read(id: string): Promise<{ record: RecoveryRecord; data: ArrayBuffer }>;
  write(record: RecoveryRecord, data: ArrayBuffer, signal: AbortSignal): Promise<void>;
  keep(ids: string[]): Promise<void>;
  clear(id?: string): Promise<void>;
  enabled(): Promise<boolean>;
  setEnabled(value: boolean): Promise<void>;
  close(): void;
}
/** Metadata and payload are separate stores to avoid loading all project buffers at
 * startup. Replacement + bounded pruning are ONE transaction; abort retains old data. */
export class IndexedRecoveryStore implements RecoveryStore {
  private db?: Promise<IDBDatabase>;
  constructor(
    private readonly factory: IDBFactory = globalThis.indexedDB,
    private readonly name = "centra-sculpt-recovery",
  ) {}
  private open(): Promise<IDBDatabase> {
    if (!this.factory)
      return Promise.reject(new Error("IndexedDB is unavailable. Recovery is off; save manually."));
    if (this.db) return this.db;
    this.db = new Promise<IDBDatabase>((resolve, reject) => {
      const request = this.factory.open(this.name, 1);
      let finished = false;
      const fail = () => {
        if (finished) return;
        finished = true;
        reject(
          new Error(
            "Local recovery storage is blocked or unavailable. Close other app tabs or save manually.",
          ),
        );
      };
      request.onupgradeneeded = () => {
        const db = request.result;
        for (const name of ["records", "payloads", "settings"])
          if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
      };
      request.onerror = fail;
      request.onblocked = fail;
      request.onsuccess = () => {
        if (finished) {
          request.result.close();
          return;
        }
        finished = true;
        const db = request.result;
        db.onclose = () => {
          this.db = undefined;
        };
        db.onversionchange = () => {
          db.close();
          this.db = undefined;
        };
        resolve(db);
      };
    }).catch((error) => {
      this.db = undefined;
      throw error;
    });
    return this.db!;
  }
  private async readValue<T>(store: string, key?: string): Promise<T> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, "readonly"),
        request =
          key === undefined ? tx.objectStore(store).getAll() : tx.objectStore(store).get(key);
      request.onsuccess = () => resolve(request.result as T);
      request.onerror = () => reject(request.error);
      tx.onabort = () => reject(tx.error ?? new Error("Recovery read interrupted."));
    });
  }
  async list(): Promise<RecoveryRecord[]> {
    const records = await this.readValue<RecoveryRecord[]>("records");
    return records.sort((a, b) => (b.order ?? 0) - (a.order ?? 0) || b.createdAt - a.createdAt);
  }
  async read(id: string): Promise<{ record: RecoveryRecord; data: ArrayBuffer }> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(["records", "payloads"], "readonly");
      let record: RecoveryRecord, data: ArrayBuffer;
      const r = tx.objectStore("records").get(id),
        p = tx.objectStore("payloads").get(id);
      r.onsuccess = () => {
        record = r.result;
      };
      p.onsuccess = () => {
        data = p.result;
      };
      tx.oncomplete = () => {
        if (
          !record ||
          !(data instanceof ArrayBuffer) ||
          record.bytes !== data.byteLength ||
          record.format !== RECOVERY_FORMAT
        )
          reject(
            new Error(
              "Recovery snapshot is missing, damaged or uses an unsupported recovery version. Older checkpoints kept.",
            ),
          );
        else resolve({ record, data });
      };
      tx.onabort = tx.onerror = () => reject(tx.error ?? new Error("Recovery read failed."));
    });
  }
  private async mutate(
    stores: string[],
    apply: (tx: IDBTransaction) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    const db = await this.open();
    if (signal?.aborted) throw new Error("Recovery write cancelled.");
    return new Promise((resolve, reject) => {
      let tx: IDBTransaction;
      try {
        tx = db.transaction(stores, "readwrite", { durability: "strict" });
      } catch {
        tx = db.transaction(stores, "readwrite");
      }
      let failure: DOMException | null = null;
      const abort = () => {
        try {
          tx.abort();
        } catch {
          /* Already committed or aborted. */
        }
      };
      signal?.addEventListener("abort", abort, { once: true });
      const cleanup = () => signal?.removeEventListener("abort", abort);
      tx.oncomplete = () => {
        cleanup();
        resolve();
      };
      tx.onerror = (event) => {
        failure = (event.target as IDBRequest)?.error ?? null;
      };
      tx.onabort = () => {
        cleanup();
        reject(
          new Error(
            signal?.aborted
              ? "Recovery write cancelled."
              : `Recovery storage write failed (${failure?.name ?? tx.error?.name ?? "transaction aborted"}). Last checkpoint kept; save manually if storage is full.`,
          ),
        );
      };
      try {
        apply(tx);
      } catch (error) {
        abort();
        cleanup();
        reject(error);
      }
    });
  }
  async write(record: RecoveryRecord, data: ArrayBuffer, signal: AbortSignal): Promise<void> {
    if (
      record.format !== RECOVERY_FORMAT ||
      !Number.isFinite(record.createdAt) ||
      !record.id ||
      data.byteLength !== record.bytes ||
      record.bytes < 16 ||
      record.bytes > MAX_PROJECT_BYTES ||
      record.bytes > RECOVERY_BYTES
    )
      throw new Error("Invalid or oversized recovery snapshot. Last checkpoint kept.");
    await this.mutate(
      ["records", "payloads"],
      (tx) => {
        const records = tx.objectStore("records"),
          payloads = tx.objectStore("payloads"),
          request = records.getAll();
        request.onsuccess = () => {
          try {
            if (signal.aborted) {
              tx.abort();
              return;
            }
            const existing = request.result as RecoveryRecord[];
            if (existing.some((r) => r.kept && r.id === record.id)) {
              tx.abort();
              return;
            }
            const old = existing
              .filter((r) => !r.kept && r.id !== record.id)
              .sort((a, b) => (b.order ?? 0) - (a.order ?? 0) || b.createdAt - a.createdAt);
            const stored = {
                ...record,
                order: Math.max(0, ...existing.map((r) => r.order ?? 0)) + 1,
              },
              all = [stored, ...old];
            let bytes = 0;
            const keep = new Set<string>();
            for (const r of all)
              if (keep.size < RECOVERY_COUNT && bytes + r.bytes <= RECOVERY_BYTES) {
                keep.add(r.id);
                bytes += r.bytes;
              }
            records.put(stored, stored.id);
            payloads.put(data, stored.id);
            for (const r of old)
              if (!keep.has(r.id)) {
                records.delete(r.id);
                payloads.delete(r.id);
              }
          } catch {
            tx.abort();
          }
        };
      },
      signal,
    );
  }
  async keep(ids: string[]): Promise<void> {
    // Pin the exact choices in a single metadata transaction. Never copy large
    // payloads or recreate checkpoints deleted by a different tab.
    await this.mutate(["records"], (tx) => {
      const records = tx.objectStore("records");
      for (const id of ids) {
        const request = records.get(id);
        request.onsuccess = () => {
          const record: RecoveryRecord | undefined = request.result;
          if (!record) tx.abort();
          else records.put({ ...record, kept: true }, id);
        };
      }
    });
  }
  async clear(id?: string): Promise<void> {
    await this.mutate(["records", "payloads"], (tx) => {
      for (const name of ["records", "payloads"]) {
        const store = tx.objectStore(name);
        if (id === undefined) store.clear();
        else store.delete(id);
      }
    });
  }
  async enabled(): Promise<boolean> {
    return (await this.readValue<boolean | undefined>("settings", "enabled")) !== false;
  }
  async setEnabled(value: boolean): Promise<void> {
    await this.mutate(["settings"], (tx) => {
      tx.objectStore("settings").put(value, "enabled");
    });
  }
  close(): void {
    void this.db?.then((db) => db.close()).catch(() => {});
    this.db = undefined;
  }
}
