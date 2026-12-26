import type { IndependentLayers } from "./independent-layers";
import { hasUniformScale } from "./transform";

const steps = [
  [
    "add",
    "Press and hold on the sphere. Repeat beside the first bump.",
    "Clay Add · Tool trigger for two eyes",
  ],
  [
    "subtract",
    "Both eyes ready? Choose Subtract and drag a smile.",
    "After both eyes · Subtract a smile",
  ],
  ["smooth", "Choose Smooth and soften one edge of the smile.", "Smooth one edge of the smile"],
  ["size", "Adjust Brush size to try a finer mark.", "Move Tool stick up or down to resize"],
  [
    "inspect",
    "Right-drag to orbit around the back, or tap the curved Flip view arrow at the top left.",
    "Turn with Support grip to see the back",
  ],
  ["undo", "Try Undo. Redo brings your change back.", "Push Support stick left to undo"],
  [
    "save",
    "Save in this browser with the disk button. Recovery is temporary. Download .form for a portable backup.",
    "Project → Save changes",
  ],
  [
    "reopen",
    "Save any later changes first. Project menu → Open from Library. Reopening clears Undo.",
    "Project → select save → Open project",
  ],
] as const;

// Match the brush admission rules. Empty host-bound regions are brushable.
export function sculptTarget(editor: IndependentLayers, xr = false) {
  if (editor.selectedGroupId) return "assembly";
  const { layer, triangles, mesher } = editor.active;
  if (!layer.visible) return "hidden";
  if (layer.locked) return "locked";
  if (layer.primitive || layer.procedural || layer.booleanModifiers?.length || layer.array?.enabled)
    return "analytic";
  if (!hasUniformScale(layer.transform)) return "scale";
  if (layer.detail) return layer.operation === "difference" ? "recess" : "raise";
  if (xr && editor.viewMode !== "separate") return "preview";
  if (!triangles && !mesher.pendingChunks) return "empty";
  if (layer.operation !== "union") return "operand";
  return "clay";
}
type Target = ReturnType<typeof sculptTarget>;
const blocked = {
  assembly: [
    "Assembly selected. Select a clay child in Layers.",
    "Assembly · select clay in Layers",
  ],
  hidden: ["Hidden. Show this layer and its parents in Layers.", "Layers · show layer and parents"],
  locked: ["Locked. Select unlocked clay in Layers.", "Layers · select unlocked clay"],
  analytic: [
    "Choose Sculpt overlay to draw on this object, or select clay in Layers.",
    "Layers → object options → Sculpt overlay",
  ],
  scale: [
    "Uneven scale. Select uniformly scaled clay in Layers.",
    "Layers · choose uniform-scale clay",
  ],
  preview: ["Select Layers in Surface view.", "Surface view → Separate Layers"],
  empty: [
    "Empty clay has no surface. Select populated clay in Layers.",
    "Empty · select clay or use Free Add",
  ],
} as const;
export function selectionAdvice(target: Target, xr = false) {
  if (target === "clay" || target === "raise" || target === "recess" || target === "operand")
    return "";
  return blocked[target][xr ? 1 : 0];
}

export class SculptGuide {
  private eye?: { layer: string; x: number; y: number; z: number; radius: number };
  private completed = new Set<string>();
  private key: string;
  private device: 1 | 2;
  constructor(xr: boolean) {
    this.device = xr ? 2 : 1;
    this.key = `centra.guide.v1.${xr ? "xr" : "desktop"}`;
    try {
      const saved = localStorage.getItem(this.key);
      if (saved) this.completed = new Set(JSON.parse(saved));
      // Respect dismissal or completion of the original seven tips.
      if (this.completed.has("save") && !this.savedEntry && !this.completed.has("reopen")) {
        if (this.action === "reopen") this.completed.add("reopen");
        else this.completed.delete("save");
      }
    } catch {
      /* Storage can be disabled. Keep this session usable. */
    }
  }
  private get savedEntry() {
    return [...this.completed].find((id) => typeof id === "string" && id.startsWith("entry:"));
  }
  saved(id: string) {
    if (!this.action || this.completed.has("reopen")) return;
    const previous = this.savedEntry;
    if (previous) this.completed.delete(previous);
    this.completed.add(`entry:${id}`);
    const advanced = !this.completed.has("save");
    this.completed.add("save");
    this.publish(advanced);
  }
  opened(id: string) {
    if (this.completed.delete(`entry:${id}`)) this.mark("reopen");
  }
  get action() {
    return steps.find(([id]) => !this.completed.has(id))?.[0];
  }
  get text() {
    if (this.eye && this.action === "add")
      return this.device === 2
        ? "Tool trigger beside the first eye"
        : "One eye down. Add a second bump beside it.";
    return steps.find(([id]) => !this.completed.has(id))?.[this.device] ?? "";
  }
  prompt(target: Target, opposite = false) {
    const action = this.action;
    if (!action) return "";
    const xr = this.device === 2;
    const advice = selectionAdvice(target, xr);
    if (advice) return advice;
    if (action === "add" || action === "subtract" || action === "smooth") {
      if (target === "recess")
        return xr
          ? "Add carves · Subtract erases"
          : "Inside the outline, Add carves the recess. Subtract erases it.";
      if (target === "raise")
        return xr
          ? "Add raises clay inside the outline"
          : "Use Add on the host inside the outline to raise clay.";
      if (target === "operand")
        return xr
          ? "Boolean operand · edit with care"
          : "This layer changes a Boolean result. Choose additive clay in Layers to practise.";
      if (xr && opposite && action === "subtract")
        return "Both eyes? Hold Support + Tool triggers for a smile";
    }
    return this.text;
  }
  get count() {
    return steps.length - steps.filter(([id]) => !this.completed.has(id)).length;
  }
  get total() {
    return steps.length;
  }
  changed?: (advanced: boolean) => void;
  /** Only committed, separated dabs count. A partial pair belongs to this layer and session. */
  stroke(
    mode: string,
    layer: string,
    point: { x: number; y: number; z: number } | undefined,
    radius: number,
  ) {
    if (mode === "add" && this.action === "add") {
      if (!point) return;
      if (!this.eye || this.eye.layer !== layer) {
        this.eye = { layer, x: point.x, y: point.y, z: point.z, radius };
        this.changed?.(true);
        return;
      }
      const { x, y, z } = this.eye;
      if (Math.hypot(point.x - x, point.y - y, point.z - z) < Math.min(radius, this.eye.radius))
        return;
      this.eye = undefined;
    }
    this.mark(mode);
  }
  mark(action: string) {
    if (action === "undo" && this.eye) {
      this.eye = undefined;
      this.changed?.(false);
    }
    if (this.completed.has(action) || !steps.some(([id]) => id === action)) return;
    this.completed.add(action);
    this.publish(true);
  }
  reset(dismiss = false) {
    this.eye = undefined;
    this.completed = new Set(dismiss ? steps.map(([id]) => id) : []);
    this.publish(false);
  }
  private publish(advanced: boolean) {
    try {
      localStorage.setItem(this.key, JSON.stringify([...this.completed]));
    } catch {
      /* Session only. */
    }
    this.changed?.(advanced);
  }
}
export const desktopGuide = new SculptGuide(false);
export const headsetGuide = new SculptGuide(true);
