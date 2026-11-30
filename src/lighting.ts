/** Display-only, workspace-local lighting. Optional existing native display metadata. */
export const LIGHT_IDS = ["key", "fill", "rim"] as const;
export type LightId = (typeof LIGHT_IDS)[number];
export type LightSettings = {
  type: "directional";
  enabled: boolean;
  colour: string;
  intensity: number;
  position: [number, number, number];
  target: [number, number, number];
  /** Optional layer whose current centre this light tracks. */
  targetLayerId?: string;
  roll?: number;
};
export type LightingSettings = {
  version: 1;
  enabled: boolean;
  /** Global fill multiplier; omitted uses 10% with the rig on, 100% otherwise. */
  ambientIntensity?: number;
  /** Horizontal rotation of the studio reflection map in degrees. */
  reflectionAngle?: number;
  /** Optional viewport-only shadow preference. Older projects keep shadows off. */
  shadows?: { enabled: boolean };
  lights: Record<LightId, LightSettings>;
};
export const LIGHT_COLOURS = ["#fff4df", "#d6eaff", "#ffffff", "#ff963d", "#38baff", "#b56bff"];
export function defaultLighting(): LightingSettings {
  return {
    version: 1,
    enabled: false,
    lights: {
      key: {
        type: "directional",
        enabled: true,
        colour: "#ff963d",
        intensity: 3.4,
        position: [-2, 2, 2],
        target: [0, 0, 0],
      },
      fill: {
        type: "directional",
        enabled: true,
        colour: "#38baff",
        intensity: 1.4,
        position: [2, 1, 1],
        target: [0, 0, 0],
      },
      rim: {
        type: "directional",
        enabled: true,
        colour: "#b56bff",
        intensity: 2,
        position: [0, 2, -2],
        target: [0, 0, 0],
      },
    },
  };
}
export function validateLighting(value: unknown): LightingSettings {
  const fail = (): never => {
    throw new Error("Invalid project lighting settings.");
  };
  if (!value || typeof value !== "object" || Array.isArray(value)) return fail();
  const s = value as LightingSettings;
  if (
    s.version !== 1 ||
    typeof s.enabled !== "boolean" ||
    !s.lights ||
    typeof s.lights !== "object"
  )
    return fail();
  const result = defaultLighting();
  result.enabled = s.enabled;
  if (s.shadows !== undefined) {
    if (!s.shadows || typeof s.shadows !== "object" || typeof s.shadows.enabled !== "boolean")
      return fail();
    result.shadows = { enabled: s.shadows.enabled };
  }
  if (s.ambientIntensity !== undefined) {
    if (!Number.isFinite(s.ambientIntensity) || s.ambientIntensity < 0 || s.ambientIntensity > 2)
      return fail();
    result.ambientIntensity = s.ambientIntensity;
  }
  if (s.reflectionAngle !== undefined) {
    if (!Number.isFinite(s.reflectionAngle) || s.reflectionAngle < -180 || s.reflectionAngle > 180)
      return fail();
    result.reflectionAngle = s.reflectionAngle;
  }
  for (const id of LIGHT_IDS) {
    const l = s.lights[id];
    if (
      !l ||
      l.type !== "directional" ||
      typeof l.enabled !== "boolean" ||
      typeof l.colour !== "string" ||
      !/^#[0-9a-f]{6}$/i.test(l.colour) ||
      !Number.isFinite(l.intensity) ||
      l.intensity < 0 ||
      l.intensity > 6
    )
      return fail();
    for (const v of [l.position, l.target])
      if (
        !Array.isArray(v) ||
        v.length !== 3 ||
        !v.every((n) => typeof n === "number" && Number.isFinite(n) && Math.abs(n) <= 1000)
      )
        return fail();
    if (Math.hypot(...l.position.map((n, i) => n - l.target[i])) < 0.001) return fail();
    if (l.roll !== undefined && (!Number.isFinite(l.roll) || Math.abs(l.roll) > Math.PI))
      return fail();
    if (
      l.targetLayerId !== undefined &&
      (typeof l.targetLayerId !== "string" ||
        !l.targetLayerId.length ||
        l.targetLayerId.length > 160)
    )
      return fail();
    result.lights[id] = {
      ...(l.targetLayerId ? { targetLayerId: l.targetLayerId } : {}),
      ...(l.roll === undefined ? {} : { roll: l.roll }),
      type: "directional",
      enabled: l.enabled,
      colour: l.colour.toLowerCase(),
      intensity: l.intensity,
      position: [...l.position],
      target: [...l.target],
    };
  }
  return result;
}

/** Shared by the ambient hemisphere and studio environment, independent of material style. */
export function ambientIntensity(settings: LightingSettings): number {
  return settings.ambientIntensity ?? (settings.enabled ? 0.1 : 1);
}
