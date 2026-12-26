import { Vector3 } from "three";
import { exportFilename } from "./export-filename";
import type { SdfLayer } from "./layers";
import type { PrintFace } from "./print-orientation";
import {
  chosenFace,
  type Placement,
  type PlateOrientation,
  type PlatePart,
  PREVIEW_SIZE,
  type PrintBed,
  plateBuildAxis,
} from "./print-plate";
import type { PlateReply, PlateRequest } from "./print-plate-worker";
import type { Directory } from "./project-folders";
import { folderExport } from "./project-workspace";
import type { PrintReport } from "./stl-export";
import { transformMatrix } from "./transform";
import "./print-plate.css";

export type PlateEntry = { part: PlatePart; report: PrintReport; layerId?: string };

export function plateEntry(
  name: string,
  data: ArrayBuffer,
  report: PrintReport,
  layer?: SdfLayer,
): PlateEntry {
  if (
    report.blocking.length ||
    report.boundaryEdges ||
    report.nonManifoldEdges ||
    report.inconsistentEdges ||
    report.invertedComponents ||
    report.degenerateTriangles
  )
    throw Error(
      name + " needs a closed, consistently wound mesh for 3MF. Check the STL print report.",
    );
  const up = new Vector3(0, 1, 0),
    right = new Vector3(1, 0, 0);
  if (layer) {
    const matrix = transformMatrix(layer.transform);
    up.transformDirection(matrix);
    right.transformDirection(matrix);
  }
  return {
    layerId: layer?.id,
    part: {
      name,
      data,
      role: layer?.assemblyPart?.enclosure?.role,
      up: up.toArray(),
      right: right.toArray(),
    },
    report,
  };
}

function faceLabel(part: PlatePart, { normal }: PrintFace) {
  const n = new Vector3(...normal);
  const vertical = n.dot(new Vector3(...part.up));
  if (vertical > 0.99999) return part.role === "lid" ? "Lid exterior down" : "Top down";
  if (vertical < -0.99999) return part.role === "base" ? "Base upright" : "Bottom down";
  const side = n.dot(new Vector3(...part.right));
  if (Math.abs(side) > 0.99999) return side > 0 ? "Right side down" : "Left side down";
  const front = n.dot(new Vector3(...part.right).cross(new Vector3(...part.up)));
  if (Math.abs(front) > 0.99999) return front > 0 ? "Front down" : "Back down";
  return "Angled face";
}

function preview(canvas: HTMLCanvasElement, bed: PrintBed, placements: Placement[]) {
  const scale = 480 / Math.max(bed.width, bed.depth);
  const w = bed.width * scale,
    h = bed.depth * scale;
  canvas.width = Math.ceil(w * 2);
  canvas.height = Math.ceil(h * 2);
  const ctx = canvas.getContext("2d")!;
  ctx.scale(2, 2);
  ctx.fillStyle = "#edf1eb";
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = "#d6e0d7";
  const step = scale * (Math.max(bed.width, bed.depth) > 500 ? 50 : 10);
  for (let x = step; x < w; x += step) ctx.fillRect(x, 0, 0.7, h);
  for (let y = h - step; y > 0; y -= step) ctx.fillRect(0, y, w, 0.7);
  const tile = document.createElement("canvas");
  tile.width = tile.height = PREVIEW_SIZE;
  const paint = tile.getContext("2d")!;
  placements.forEach((p, index) => {
    const pixels = paint.createImageData(PREVIEW_SIZE, PREVIEW_SIZE);
    p.footprint.forEach((v, i) => {
      if (v) pixels.data.set(v === 2 ? [37, 92, 79, 255] : [159, 195, 180, 255], i * 4);
    });
    paint.putImageData(pixels, 0, 0);
    const x = p.x * scale,
      y = h - (p.y + p.depth) * scale;
    ctx.drawImage(tile, x, y, p.width * scale, p.depth * scale);
    const cx = x + (p.width * scale) / 2,
      cy = y + (p.depth * scale) / 2;
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    ctx.arc(cx, cy, 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#24453d";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "bold 14px sans-serif";
    ctx.fillText(String(index + 1), cx, cy + 0.5);
  });
}

export function mountPrintPlate(
  host: HTMLElement,
  entries: PlateEntry[],
  projectName: string,
  directory: Directory | undefined,
  budget: number,
  current: () => boolean,
  inspection: {
    select: (orientation: PlateOrientation) => void;
    changed: (
      id: string,
      axis: PlateOrientation["axis"] | undefined,
      onChecked: () => void,
    ) => boolean;
  },
) {
  const worker = new Worker(new URL("./print-plate-worker.ts", import.meta.url), {
    type: "module",
  });
  const panel = document.createElement("section");
  panel.id = "print-plate";
  panel.innerHTML = `
    <h3>Print plate · 1:1</h3>
    <div class="plate-bed">
      <label>Bed width (mm)<input id="plate-width" type="number" min="20" max="5000" value="256"></label>
      <label>Bed depth (mm)<input id="plate-depth" type="number" min="20" max="5000" value="256"></label>
    </div>
    <p>5 mm edge margin · 6 mm between parts. Confirm your usable bed size, height and any exclusions in the slicer.</p>
    <div id="plate-orientations"></div>
    <figure hidden><canvas role="img" aria-label="Top view of parts on the plate, with bed contact highlighted"></canvas>
      <figcaption><i></i>Bed contact <i></i>Overhang or raised surface</figcaption>
    </figure>
    <p id="plate-status" role="status"></p>
    <div class="plate-actions"><button type="button" id="plate-stop">Cancel 3MF</button><a id="plate-download" class="export-part-download" hidden>Download 3MF</a></div>
    <p>Open the 3MF in Bambu Studio or another slicer. Check supports, adhesion and first-layer contact before printing.</p>`;
  host.append(panel);
  const fields = panel.querySelectorAll<HTMLInputElement>("input");
  const actions = panel.querySelector<HTMLElement>(".plate-actions")!;
  const stop = panel.querySelector<HTMLButtonElement>("#plate-stop")!;
  const link = panel.querySelector<HTMLAnchorElement>("#plate-download")!;
  const status = panel.querySelector<HTMLElement>("#plate-status")!;
  const figure = panel.querySelector("figure")!;
  const name = exportFilename(projectName, "3mf");
  const parts = entries.map((e) => e.part);
  const controls = entries.map(({ part, report, layerId }, index) => {
    const row = document.createElement("div");
    row.className = "plate-part";
    const label = document.createElement("label");
    label.textContent = index + 1 + ". " + part.name;
    const select = document.createElement("select");
    select.setAttribute("aria-label", part.name + " bed face");
    select.add(new Option("Automatic", "auto"));
    select.add(new Option("Opposite of automatic", "reverse"));
    select.add(new Option("Bottom down", "upright"));
    select.add(new Option("Top down", "inverted"));
    label.append(select);
    const info = document.createElement("span");
    const check = document.createElement("button");
    check.type = "button";
    check.className = "plate-check";
    check.hidden = true;
    check.textContent = "Check this orientation";
    check.setAttribute("aria-controls", "manufacturing-profiles");
    const note = document.createElement("span");
    note.setAttribute("role", "status");
    const stale = document.createElement("span");
    stale.className = "error";
    stale.setAttribute("role", "status");
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = report.warnings.length
      ? "Print report · " +
        report.warnings.length +
        (report.warnings.length === 1 ? " warning" : " warnings")
      : "Print report";
    const body = document.createElement("pre");
    body.textContent = JSON.stringify(report, null, 2);
    details.append(summary);
    for (const text of report.warnings) {
      const note = document.createElement("p");
      note.className = "error";
      note.textContent = text;
      details.append(note);
    }
    details.append(body);
    row.append(label, info, check, note, stale, details);
    panel.querySelector("#plate-orientations")!.append(row);
    return { select, info, check, note, stale, layerId };
  });
  let facesByPart: PrintFace[][] = [];
  let url: string | undefined,
    id = 0,
    timer = 0,
    stopped = false;
  function clear() {
    id++;
    clearTimeout(timer);
    if (url) URL.revokeObjectURL(url);
    url = undefined;
    link.hidden = figure.hidden = true;
    link.removeAttribute("href");
    actions.querySelector(".save-export-folder")?.remove();
    for (const { info, check, note } of controls) {
      info.textContent = note.textContent = "";
      check.hidden = true;
      check.onclick = null;
    }
  }
  function report(text: string, error = false) {
    status.textContent = text;
    status.classList.toggle("error", error);
  }
  function cancel(text: string) {
    clear();
    worker.terminate();
    stopped = true;
    stop.hidden = true;
    for (const { select } of controls) select.disabled = true;
    for (const field of fields) field.disabled = true;
    report(text, true);
  }
  const bed = (): PrintBed => ({ width: fields[0].valueAsNumber, depth: fields[1].valueAsNumber });
  function request(first: boolean) {
    if (stopped) return;
    if (!current()) return cancel("Project changed. Prepare the export again.");
    clear();
    stop.hidden = false;
    report(first ? "Checking flat faces and arranging parts…" : "Updating print plate…");
    const run = () => {
      const job: PlateRequest = {
        id,
        budget,
        bed: bed(),
        choices: controls.map((c) => c.select.value),
        sources: first ? parts : undefined,
      };
      worker.postMessage(job, first ? parts.map((p) => p.data) : []);
    };
    if (first) run();
    else timer = window.setTimeout(run, 180);
  }
  worker.onerror = () => cancel("3MF worker failed. Try a smaller export.");
  worker.onmessage = ({ data }: MessageEvent<PlateReply>) => {
    if (data.id !== id || stopped) return;
    if (!current()) return cancel("Project changed. Prepare the export again.");
    stop.hidden = true;
    facesByPart = data.faces;
    data.faces.forEach((faces, i) => {
      const { select } = controls[i];
      if (select.options[0].text !== "Automatic") return;
      select.options[0].text = "Auto · " + faceLabel(parts[i], faces[0]);
      faces.forEach((face, n) => {
        if (n > 0)
          select.add(
            new Option(
              faceLabel(parts[i], face) + " · " + face.area.toFixed(1) + " mm²",
              String(n),
            ),
          );
      });
    });
    if (!data.result) return report(data.error ?? "Could not prepare 3MF.", true);
    const { placements, archive } = data.result;
    placements.forEach((p, i) => {
      const label = [p.width, p.depth, p.height].map((n) => n.toFixed(2)).join(" × ");
      const review = p.review || (controls[i].select.value === "auto" && data.faces[i][0].review);
      controls[i].info.textContent =
        label +
        " mm · " +
        p.contact.toFixed(1) +
        " mm² contact" +
        (review ? " · Limited contact, check supports" : "");
      controls[i].info.classList.toggle("error", review);
      const { layerId, check, note, stale } = controls[i];
      const axis = plateBuildAxis(p.normal);
      if (!layerId) {
        note.textContent = "Export a single layer or marked parts to check orientation.";
      } else if (!axis) {
        note.textContent = "Angled face · checks support only the six sculpture axes.";
      } else {
        check.hidden = false;
        check.setAttribute("aria-label", `Check this orientation for ${parts[i].name} · ${axis}`);
        check.onclick = () => {
          if (!current()) return cancel("Project changed. Prepare the export again.");
          stale.textContent = "";
          inspection.select({ id: layerId, axis });
        };
      }
    });
    preview(panel.querySelector("canvas")!, bed(), placements);
    const blob = new Blob([archive], { type: "model/3mf" });
    url = URL.createObjectURL(blob);
    link.href = url;
    link.download = name;
    link.hidden = figure.hidden = false;
    const generation = id;
    folderExport(
      actions,
      directory,
      [{ name, data: blob }],
      () => generation === id && current(),
      report,
    );
    report(
      placements.length +
        " " +
        (placements.length === 1 ? "part" : "separate parts") +
        " · " +
        (blob.size / 1048576).toFixed(2) +
        " MiB",
    );
  };
  link.onclick = (e) => {
    if (!current()) {
      e.preventDefault();
      cancel("Project changed. Prepare the export again.");
    }
  };
  stop.onclick = () => cancel("3MF cancelled. Prepare again to start over.");
  controls.forEach(({ select, layerId, stale }, index) => {
    select.onchange = () => {
      const faces = facesByPart[index];
      if (layerId && faces && current()) {
        const axis = plateBuildAxis(chosenFace(parts[index], faces, select.value));
        if (
          inspection.changed(layerId, axis, () => {
            stale.textContent = "";
          })
        )
          stale.textContent =
            "Orientation changed. The previous manufacturing check is out of date.";
      }
      request(false);
    };
  });
  for (const field of fields) field.oninput = () => request(false);
  request(true);
  return () => {
    clear();
    worker.terminate();
    panel.remove();
  };
}
