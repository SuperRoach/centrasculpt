import { BoxGeometry, EdgesGeometry, Group, LineBasicMaterial, LineSegments } from "three";
import type { IndependentLayers } from "./independent-layers";
import { type DetailFace, detailFaces } from "./layers";
import { layerCapacity } from "./project";
import type { DetailRegion } from "./sculpt-detail";
import type { VolumeTransform } from "./transform";

export function mountRegions(
  root: Group,
  editor: () => IndependentLayers,
  blocked: () => boolean,
  created: (size: number) => void,
) {
  const panel = document.createElement("details");
  panel.id = "sculpt-regions";
  panel.innerHTML = `<summary>Sculpt enclosure detail</summary>
 <label>Part<select id="region-host"></select></label>
 <label>Surface<select id="region-face"><option value="pair">Both grips (−X and +X)</option>${detailFaces.map((face) => `<option>${face}</option>`).join("")}</select></label>
 <label>Effect<select id="region-effect"><option value="union">Raise clay</option><option value="difference">Carve recess</option></select></label>
 <div><label>Edge (mm)<input type="number" id="region-size" min="1" max="200" value="12" step="any"></label>
 <label>Samples<select id="region-grid"><option>64</option><option selected>128</option><option>192</option></select></label></div>
 <div><label><span>Y</span> (mm)<input type="number" value="0" step="any"></label><label><span>Z</span> (mm)<input type="number" value="0" step="any"></label></div>
 <p role="status">Position from face centre. Keep clear of mating edges.</p>
 <button id="preview-region">Preview bounds</button><button hidden id="apply-region">Create and sculpt</button><button hidden id="cancel-region">Cancel</button>`;
  document.getElementById("resolution-tools")!.after(panel);
  const host = panel.querySelector("select")!;
  const [size, u, v] = panel.querySelectorAll("input");
  const [preview, apply, cancel] = panel.querySelectorAll("button");
  const [, face, effect, grid] = panel.querySelectorAll("select");
  const status = panel.querySelector("p")!;
  const cube = new BoxGeometry(3.2, 3.2, 3.2);
  const edges = new EdgesGeometry(cube);
  cube.dispose();
  const material = new LineBasicMaterial({
    color: 0x0fbba8,
    depthTest: false,
    transparent: true,
    opacity: 0.8,
  });
  const guides = new Group();
  root.add(guides);
  function outline(pose: VolumeTransform) {
    const box = new LineSegments(edges, material);
    box.position.fromArray(pose.position);
    box.rotation.set(...pose.rotation);
    box.scale.fromArray(pose.scale);
    box.renderOrder = 15;
    guides.add(box);
  }
  let pending: { regions: DetailRegion[]; expectedRevision: string; hostId: string } | undefined;
  function reset() {
    pending = undefined;
    guides.clear();
    apply.hidden = cancel.hidden = true;
    preview.hidden = false;
    status.textContent = "Position from face centre. Keep clear of mating edges.";
    const axes =
      face.value === "pair" ? ["Y", "Z"] : [..."XYZ"].filter((a) => !face.value.endsWith(a));
    panel.querySelectorAll("span").forEach((s, i) => {
      s.textContent = axes[i];
    });
    const selected = editor().active.layer;
    if (selected.detail && selected.visible) outline(selected.transform);
  }
  panel.oninput = cancel.onclick = reset;
  panel.ontoggle = () => {
    if (!panel.open) reset();
  };
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && pending) reset();
  });
  preview.onclick = () => {
    if (blocked()) return;
    reset();
    const regions: DetailRegion[] = (face.value === "pair" ? ["-X", "+X"] : [face.value]).map(
      (f) => ({
        name: (effect.value === "union" ? "Grip " : "Recess ") + f,
        face: f as DetailFace,
        operation: effect.value as DetailRegion["operation"],
        sizeMm: size.valueAsNumber,
        resolution: Number(grid.value) as DetailRegion["resolution"],
        offsetMm: [u.valueAsNumber, v.valueAsNumber],
      }),
    );
    const layers = editor(),
      expectedRevision = layers.modellingRevision;
    try {
      const { planned, fieldBytes } = layers.sculptRegions(host.value, regions, {
        expectedRevision,
        dryRun: true,
      });
      pending = { regions, expectedRevision, hostId: host.value };
      guides.clear();
      for (const r of planned) outline(r.world);
      const capacity = layerCapacity(layers.project.layerStack.layers);
      status.textContent = `${capacity.detailLayers + planned.length}/${capacity.detailLayerLimit} regions after creation · ${capacity.layerLimit - capacity.layers}/${capacity.layerLimit} modelling slots free · ${planned[0].spacingMm.toPrecision(3)} mm per voxel · up to ${(fieldBytes / 1048576).toFixed(1)} MiB for fields alone. The lid joint and opening profiles are protected. Check wall thickness. Preview and export may sample more coarsely.`;
      preview.hidden = true;
      apply.hidden = cancel.hidden = false;
    } catch (e) {
      status.textContent = String(e);
    }
  };
  apply.onclick = () => {
    if (!pending || blocked()) return;
    try {
      const { hostId, regions, expectedRevision } = pending;
      editor().sculptRegions(hostId, regions, { expectedRevision });
      reset();
      panel.open = false;
      created(regions[0].sizeMm);
    } catch (e) {
      reset();
      status.textContent = String(e);
    }
  };
  return () => {
    const layers = editor(),
      stack = layers.project.layerStack;
    const hosts = stack.layers.filter((l) => l.assemblyPart?.enclosure);
    panel.hidden = !hosts.length;
    if (pending && pending.expectedRevision === layers.modellingRevision) return;
    const preferred = stack.active.detail?.hostId ?? stack.active.id;
    host.replaceChildren(...hosts.map((l) => new Option(l.name, l.id, false, l.id === preferred)));
    reset();
  };
}
