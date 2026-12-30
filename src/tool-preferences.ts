export const MOVE_VARIANTS = [
  "free",
  "non-elastic",
  "elastic",
  "rotate-twist",
  "pinch",
  "crease",
  "scrape",
] as const;
export type MoveVariant = (typeof MOVE_VARIANTS)[number];
export type MoveInteraction = "free" | "translate" | "rotate" | "twist";
// A saved assignment identifies an operation, independent of the last Move selection.
// "clay" meant Opposite in older projects, so an explicit Clay brush has its own id.
export const ALTERNATE_MOVES = [
  "free",
  "non-elastic",
  "elastic",
  "rotate",
  "twist",
  "pinch",
  "crease",
  "scrape",
] as const;
const ALTERNATE_TOOLS = [
  "off",
  "opposite",
  "clay-brush",
  "smooth",
  "flatten",
  "inflate",
  "paint",
  ...ALTERNATE_MOVES,
] as const;
export type AlternateTool = (typeof ALTERNATE_TOOLS)[number];
export type ToolPreferences = {
  surfaceSnap?: {
    enabled: boolean;
    targetMode: "surface" | "scene" | "bounds";
    radiusMM: number;
    align: "position" | "position-and-orientation";
    localAxis: "x" | "y" | "z";
    offsetMM: number;
    flipNormal: boolean;
    rotateAboutNormal: number;
    hysteresis: number;
  };
  moveVariant?: MoveVariant;
  symmetry: { enabled: boolean; axis: "x" | "y" | "z"; offset: number };
  path: {
    steady: number;
    straightLine: boolean;
    axis: "free" | "x" | "y" | "z";
    placement: "free" | "surface";
    snap?: 0 | 15;
  };
  move: {
    precision: boolean;
    snap: 0 | 15 | 45 | 90;
    interaction: MoveInteraction;
    placement: "surface" | "free";
    axis: "free" | "x" | "y" | "z";
    angularStrength: number;
    angleClamp: number;
    radius: number;
    falloff: number;
    strength: number;
    stiffness: number;
    mode: "non-elastic" | "elastic";
  };
  alternateTool: AlternateTool;
  stampAttachment?: {
    position: [number, number, number];
    rotation: [number, number, number, number];
    mode: "single" | "continuous";
    spacing: number;
  };
  stampRotation: [number, number, number];
};
export function defaultToolPreferences(): ToolPreferences {
  return {
    surfaceSnap: {
      enabled: false,
      targetMode: "surface",
      radiusMM: 10,
      align: "position",
      localAxis: "y",
      offsetMM: 0,
      flipNormal: false,
      rotateAboutNormal: 0,
      hysteresis: 0.003,
    },
    symmetry: { enabled: false, axis: "x", offset: 0 },
    path: { steady: 0, straightLine: false, axis: "free", placement: "free", snap: 0 },
    move: {
      precision: false,
      snap: 0,
      interaction: "free",
      placement: "free",
      axis: "free",
      angularStrength: 1,
      angleClamp: 120,
      radius: 0.3,
      falloff: 2,
      strength: 1,
      stiffness: 1,
      mode: "non-elastic",
    },
    alternateTool: "opposite",
    stampRotation: [0, 0, 0],
  };
}
export function validateToolPreferences(value: unknown): ToolPreferences {
  const object = (v: unknown): Record<string, unknown> => {
      if (!v || typeof v !== "object" || Array.isArray(v))
        throw new Error("Invalid tool preferences.");
      return v as Record<string, unknown>;
    },
    num = (v: unknown, min: number, max: number) => {
      if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max)
        throw new Error("Invalid tool preference number.");
      return v;
    },
    bool = (v: unknown) => {
      if (typeof v !== "boolean") throw new Error("Invalid tool preference flag.");
      return v;
    },
    choice = <T extends string | number>(v: unknown, choices: readonly T[]): T => {
      if (!choices.includes(v as T)) throw new Error("Invalid tool preference choice.");
      return v as T;
    };
  const d = object(value),
    s = object(d.symmetry),
    p = object(d.path),
    m = object(d.move);
  const snap = d.surfaceSnap === undefined ? undefined : object(d.surfaceSnap);
  if (!Array.isArray(d.stampRotation) || d.stampRotation.length !== 3)
    throw new Error("Invalid stamp rotation preference.");
  const a = d.stampAttachment === undefined ? undefined : object(d.stampAttachment);
  let attachment: ToolPreferences["stampAttachment"];
  if (a) {
    if (
      !Array.isArray(a.position) ||
      a.position.length !== 3 ||
      !Array.isArray(a.rotation) ||
      a.rotation.length !== 4
    )
      throw new Error("Invalid stamp attachment.");
    const rotation = a.rotation.map((v) => num(v, -1, 1)) as [number, number, number, number];
    if (Math.abs(Math.hypot(...rotation) - 1) > 1e-5)
      throw new Error("Invalid attachment quaternion.");
    attachment = {
      position: a.position.map((v) => num(v, -100, 100)) as [number, number, number],
      rotation,
      mode: choice(a.mode, ["single", "continuous"]),
      spacing: num(a.spacing, 0.05, 3),
    };
  }
  return {
    ...(snap
      ? {
          surfaceSnap: {
            enabled: bool(snap.enabled),
            targetMode: choice(snap.targetMode, ["surface", "scene", "bounds"] as const),
            radiusMM: num(snap.radiusMM, 0.1, 500),
            align: choice(snap.align, ["position", "position-and-orientation"] as const),
            localAxis: choice(snap.localAxis, ["x", "y", "z"] as const),
            offsetMM: num(snap.offsetMM, -1000, 1000),
            flipNormal: bool(snap.flipNormal),
            rotateAboutNormal: num(snap.rotateAboutNormal, -Math.PI * 2, Math.PI * 2),
            hysteresis: num(snap.hysteresis, 0, 0.1),
          },
        }
      : {}),
    ...(d.moveVariant === undefined ? {} : { moveVariant: choice(d.moveVariant, MOVE_VARIANTS) }),
    ...(attachment ? { stampAttachment: attachment } : {}),
    symmetry: {
      enabled: bool(s.enabled),
      axis: choice(s.axis, ["x", "y", "z"]),
      offset: num(s.offset, -100, 100),
    },
    path: {
      steady: num(p.steady, 0, 100),
      straightLine: bool(p.straightLine),
      axis: choice(p.axis, ["free", "x", "y", "z"]),
      placement: choice(p.placement, ["free", "surface"]),
      snap: p.snap === undefined ? 0 : choice(p.snap, [0, 15] as const),
    },
    move: {
      precision: bool(m.precision),
      snap: choice(m.snap, [0, 15, 45, 90]),
      interaction: choice(m.interaction, ["free", "translate", "rotate", "twist"]),
      placement: m.placement === undefined ? "free" : choice(m.placement, ["surface", "free"]),
      axis: choice(m.axis, ["free", "x", "y", "z"]),
      angularStrength: num(m.angularStrength, 0.1, 2),
      angleClamp: num(m.angleClamp, 15, 180),
      radius: num(m.radius, 0.12, 0.5),
      falloff: num(m.falloff, 1, 4),
      strength: num(m.strength, 0.01, 1),
      stiffness: num(m.stiffness, 0.25, 4),
      mode: m.mode === "preview" ? "non-elastic" : choice(m.mode, ["non-elastic", "elastic"]),
    },
    alternateTool:
      d.alternateTool === "clay" ? "opposite" : choice(d.alternateTool, ALTERNATE_TOOLS),
    stampRotation: d.stampRotation.map((v) => num(v, -2 * Math.PI, 2 * Math.PI)) as [
      number,
      number,
      number,
    ],
  };
}
