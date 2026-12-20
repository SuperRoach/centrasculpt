import { analysePrintFaces, type PrintFace } from "./print-orientation";
import {
  chosenFace,
  layoutPlate,
  type Placement,
  type PlatePart,
  type PrintBed,
} from "./print-plate";
import { write3MF } from "./three-mf";

export type PlateRequest = {
  id: number;
  sources?: PlatePart[];
  bed: PrintBed;
  choices: string[];
  budget: number;
};
export type PlateReply = {
  id: number;
  faces: PrintFace[][];
  result?: { placements: Placement[]; archive: Uint8Array<ArrayBuffer> };
  error?: string;
};

// Own the final meshes for the lifetime of the export dialog. Reorienting
// or changing bed dimensions never touches the editor or evaluates CSG again.
let parts: PlatePart[] = [],
  faces: PrintFace[][] = [];
self.onmessage = ({ data: request }: MessageEvent<PlateRequest>) => {
  const { id, sources, choices, bed, budget } = request;
  try {
    if (sources) {
      parts = sources;
      faces = parts.map(({ data, role, up, right }) => {
        const direction = role === "lid" ? 1 : -1;
        return analysePrintFaces(
          data,
          [direction * up[0], direction * up[1], direction * up[2]],
          right,
        );
      });
    }
    const normals = parts.map((p, i) => chosenFace(p, faces[i], choices[i]));
    const placements = layoutPlate(parts, normals, bed);
    const archive = write3MF(
      parts.map(({ name, data }, i) => ({ name, data, transform: placements[i].transform })),
      budget,
    );
    const reply: PlateReply = { id, faces, result: { placements, archive } };
    self.postMessage(reply, { transfer: [archive.buffer] });
  } catch (error) {
    const reply: PlateReply = {
      id,
      faces,
      error: error instanceof Error ? error.message : String(error),
    };
    self.postMessage(reply);
  }
};
