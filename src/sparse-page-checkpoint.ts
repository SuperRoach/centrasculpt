import type { DenseLatticeLayout } from "./sdf";

export type PageScope = DenseLatticeLayout & {
  projectId: string;
  layerId: string;
  defaultValue: number;
};
export type PageRecord = { id: number; file: string; digest: string; negative: boolean };
export type PageLibraryBinding = { revision: number; writeToken: string };
export type PageCheckpoint = {
  sequence: number;
  token: string;
  records: PageRecord[];
  library?: PageLibraryBinding;
};
export type PageChange = { id: number; values: Float32Array };
export type PageRequest =
  | { kind: "open"; scope: PageScope }
  | { kind: "read"; scope: PageScope; records: PageRecord[] }
  | {
      kind: "commit";
      scope: PageScope;
      parent?: string;
      changes: PageChange[];
      library?: PageLibraryBinding;
    };
export type OpenPages = { available: boolean; checkpoint?: PageCheckpoint; recovered?: boolean };

export interface PageStorage {
  open(scope: PageScope): Promise<OpenPages>;
  read(scope: PageScope, records: PageRecord[]): Promise<Float32Array[]>;
  commit(
    scope: PageScope,
    changes: PageChange[],
    parent?: string,
    signal?: AbortSignal,
    library?: PageLibraryBinding,
  ): Promise<PageCheckpoint>;
}
