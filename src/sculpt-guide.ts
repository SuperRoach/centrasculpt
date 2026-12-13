const steps = [
  ["add", "Drag on the sphere to add clay.", "Hold Tool trigger to add clay"],
  ["subtract", "Choose Subtract and drag to carve.", "Carve with Subtract in Tools"],
  ["smooth", "Choose Smooth and brush over a ridge.", "Smooth a ridge with Smooth"],
  ["size", "Adjust Brush Radius to change the size.", "Move Tool stick up or down to resize"],
  ["inspect", "Right-drag to orbit around your work.", "Hold Support grip to move the workspace"],
  ["undo", "Try Undo. Redo brings your stroke back.", "Push Support stick left to undo"],
  [
    "save",
    "Save in this browser. Download a .form backup from the project menu.",
    "Open Project and save in the Library",
  ],
] as const;
export class SculptGuide {
  private completed = new Set<string>();
  private key: string;
  private device: 1 | 2;
  constructor(xr: boolean) {
    this.device = xr ? 2 : 1;
    this.key = `centra.guide.v1.${xr ? "xr" : "desktop"}`;
    try {
      const saved = localStorage.getItem(this.key);
      if (saved) this.completed = new Set(JSON.parse(saved));
    } catch {
      /* Storage can be disabled. Keep this session usable. */
    }
  }
  get action() {
    return steps.find(([id]) => !this.completed.has(id))?.[0];
  }
  get text() {
    return steps.find(([id]) => !this.completed.has(id))?.[this.device] ?? "";
  }
  get count() {
    return steps.length - steps.filter(([id]) => !this.completed.has(id)).length;
  }
  get total() {
    return steps.length;
  }
  changed?: () => void;
  mark(action: string) {
    if (this.completed.has(action) || !steps.some(([id]) => id === action)) return;
    this.completed.add(action);
    this.publish();
  }
  reset(dismiss = false) {
    this.completed = new Set(dismiss ? steps.map(([id]) => id) : []);
    this.publish();
  }
  private publish() {
    try {
      localStorage.setItem(this.key, JSON.stringify([...this.completed]));
    } catch {
      /* Session only. */
    }
    this.changed?.();
  }
}
export const desktopGuide = new SculptGuide(false);
export const headsetGuide = new SculptGuide(true);
