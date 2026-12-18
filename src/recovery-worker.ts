import { NativeRecordCache, saveSculptProject } from "./project-encoder";

import { checksum } from "./project-snapshot";
import { hydrateProject } from "./project-transfer";

let cache: NativeRecordCache | undefined;

/** Reuses the existing native validator/serializer. Termination discards all staging. */
self.onmessage = ({ data: d }) => {
  try {
    const start = performance.now(),
      project = hydrateProject(d.snapshot);
    if (d.reuse) cache ??= new NativeRecordCache();
    else cache = undefined;
    const data = saveSculptProject(project, undefined, undefined, cache),
      result = {
        hits: cache?.hits,
        data,
        checksum: checksum(data),
        milliseconds: performance.now() - start,
      };
    self.postMessage({ id: d.id, result }, { transfer: [data] });
  } catch (error) {
    self.postMessage({ id: d.id, error: error instanceof Error ? error.message : String(error) });
  }
};
