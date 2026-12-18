import type { PrimitiveSource } from "./parametric-primitive";

export const COMPONENT_LIMIT = 12;

type XYZ = [number, number, number];
export type ComponentEnvelopeVolume = {
  name: string;
  centerMm: XYZ;
  rotation: XYZ;
  heightMm: number;
} & (
  | { shape: "box"; widthMm: number; depthMm: number }
  | { shape: "frustum"; bottomDiameterMm: number; topDiameterMm: number }
);

export function envelopePrimitive(volume: ComponentEnvelopeVolume): PrimitiveSource {
  return volume.shape === "box"
    ? { kind: "box", width: volume.widthMm, height: volume.heightMm, depth: volume.depthMm }
    : {
        kind: "cylinder",
        diameter: Math.max(volume.bottomDiameterMm, volume.topDiameterMm),
        height: volume.heightMm,
        bottomDiameter: volume.bottomDiameterMm,
        topDiameter: volume.topDiameterMm,
      };
}

export type ComponentHole = { x: number; z: number; diameter: number };
type Housing = { at: XYZ; size: XYZ; colour: number };

const pcb = 0x237750,
  metal = 0xb9c1c7,
  black = 0x242832;
const housing = (at: XYZ, size: XYZ, colour = metal): Housing => ({ at, size, colour });
const fourHoles = (left: number, right: number, halfDepth: number): ComponentHole[] =>
  [left, right].flatMap((x) => [-halfDepth, halfDepth].map((z) => ({ x, z, diameter: 2.7 })));

type Preset = {
  name: string;
  dimensions: XYZ;
  holes: ComponentHole[];
  housings: Housing[];
  cornerRadius?: number;
  colour: number;
  manufacturer?: string;
  drawing?: string;
  revision?: string;
  checked?: string;
  verified: string;
  unspecified: string;
};

export const COMPONENT_PRESETS = {
  pcb: {
    name: "Generic PCB",
    dimensions: [50, 1.6, 30],
    colour: pcb,
    holes: [],
    housings: [],
    verified: "User-entered nominal dimensions",
    unspecified: "Manufacturing tolerances",
  },
  pi4: {
    name: "Raspberry Pi 4 Model B",
    dimensions: [85, 1.6, 56],
    colour: pcb,
    holes: fourHoles(-39, 19, 24.5),
    cornerRadius: 3,
    housings: [
      housing([34.9, 6.75, -17.75], [21.4, 13.5, 15.5]),
      housing([36.8, 8, 1], [17.6, 16, 13]),
      housing([36.8, 8, 19], [17.6, 16, 13]),
      housing([-31.3, 1.6, 24.8], [8.8, 3.2, 7.8]),
      housing([-16.5, 1.5, 25.3], [6.2, 3, 8]),
      housing([-3, 1.5, 25.3], [6.2, 3, 8]),
      housing([11.5, 3, 23], [7, 6, 15]),
      housing([-10, 4.25, -24.5], [51, 8.5, 5], black),
      housing([-13.25, 1.2, -4.5], [15, 2.4, 15], black),
    ],
    manufacturer: "Raspberry Pi",
    drawing:
      "https://pip-assets.raspberrypi.com/categories/559-mechanical/documents/RP-001185-MD-1-Mechanical%20Drawing.pdf",
    checked: "2026-11-23",
    revision: "RP-001185-MD-1",
    verified: "PCB outline, mounting holes and dimensioned connector positions",
    unspecified:
      "PCB thickness, housing envelopes, cable clearance and tolerances are illustrative",
  },
  pi5: {
    name: "Raspberry Pi 5",
    dimensions: [85, 1.6, 56],
    colour: pcb,
    holes: fourHoles(-39, 19, 24.5),
    cornerRadius: 3,
    housings: [],
    manufacturer: "Raspberry Pi",
    drawing:
      "https://pip-assets.raspberrypi.com/categories/892-raspberry-pi-5/documents/RP-008347-DS-1-raspberry-pi-5-mechanical-drawing.pdf",
    checked: "2026-12-19",
    revision: "RP-008347-DS-1",
    verified:
      "Nominal PCB outline, mounting centres and 2.7 mm hole diameter; dimensioned port positions",
    unspecified:
      "PCB thickness is illustrative; connector bodies, heights, cable envelopes and tolerances must be measured on the board",
  },
  zero2: {
    name: "Raspberry Pi Zero 2 W",
    dimensions: [65, 1.6, 30],
    colour: pcb,
    holes: fourHoles(-29, 29, 11.5),
    housings: [
      housing([-20.1, 1.5, 14], [11, 3, 7]),
      housing([8.9, 1.5, 14], [8, 3, 6]),
      housing([21.5, 1.5, 14], [8, 3, 6]),
      housing([0, 1, 0], [12, 2, 12], black),
    ],
    manufacturer: "Raspberry Pi",
    drawing: "https://pip.raspberrypi.com/documents/RP-008358-DS",
    checked: "2026-11-23",
    revision: "RP-008358-DS-1",
    verified: "PCB outline, mounting centres and Mini HDMI and Micro USB positions",
    unspecified: "Hole diameter, thickness, housing envelopes and tolerances are illustrative",
  },
  devkit: {
    name: "ESP32-DevKitC V4",
    dimensions: [27.94, 1.6, 48.26],
    colour: 0x293033,
    holes: [],
    housings: [
      housing([0, 1.5, -11.5], [18, 3, 25.26]),
      housing([0, 0.45, -27.15], [18, 0.9, 6.04], pcb),
      housing([-12.7, 3, 0], [2.54, 6, 48.26], black),
      housing([12.7, 3, 0], [2.54, 6, 48.26], black),
      housing([0, 1.5, 23], [8, 3, 6]),
      housing([-7, 1, 20], [4, 2, 4], metal),
      housing([7, 1, 20], [4, 2, 4], metal),
    ],
    manufacturer: "Espressif",
    drawing: "https://dl.espressif.com/dl/schematics/esp32_devkitc_v4_dimensions.pdf",
    checked: "2026-11-23",
    revision: "DevKitC V4 dimension drawing",
    verified: "PCB outline, antenna overhang, header pitch and row spacing",
    unspecified: "Thickness, header heights, housing envelopes and tolerances are illustrative",
  },
  tactile: {
    name: "Generic 6 × 6 mm tactile switch",
    dimensions: [6, 3.5, 6],
    colour: 0x33363b,
    holes: [],
    housings: [-1, 1].flatMap((side) =>
      [-2.25, 2.25].map((z) => housing([side * 3.45, -2.1, z], [0.9, 2.2, 0.6])),
    ),
    drawing:
      "https://rapidroboticsaustralia.com.au/products/spst-push-button-tactile-switch-4-pins",
    checked: "2026-11-23",
    revision: "Retail listing",
    verified: "6 × 6 mm body footprint and 1 mm cap height",
    unspecified:
      "Body height, cap diameter and four pin envelopes are illustrative. Travel unspecified",
  },
} satisfies Record<string, Preset>;

export type ComponentPreset = keyof typeof COMPONENT_PRESETS;
export type ComponentReference = {
  id: string;
  preset: ComponentPreset;
  positionMm: XYZ;
  rotation: XYZ;
  scale: number;
  visible: boolean;
  opacity: number;
  hostId?: string;
  gapMm?: number;
  dimensions?: XYZ;
  holes?: ComponentHole[];
  envelopes?: ComponentEnvelopeVolume[];
  envelopeStyle?: "shaded" | "wireframe";
  envelopeOpacity?: number;
};

export function presetFor(id: ComponentPreset): Preset {
  return COMPONENT_PRESETS[id];
}

export function componentDimensions(record: ComponentReference): XYZ {
  return record.dimensions ?? presetFor(record.preset).dimensions;
}

export function componentHoles(record: ComponentReference): ComponentHole[] {
  return record.holes ?? presetFor(record.preset).holes;
}

export function validateComponents(value: unknown): ComponentReference[] {
  if (!Array.isArray(value) || value.length > COMPONENT_LIMIT)
    throw new Error(`At most ${COMPONENT_LIMIT} 3D component references are supported.`);
  const ids = new Set<string>();
  const fail = () => {
    throw new Error("Invalid 3D component reference or mounting hole.");
  };
  const number = (value: unknown, min: number, max: number): number =>
    typeof value === "number" && Number.isFinite(value) && value >= min && value <= max
      ? value
      : fail();
  function triple(value: unknown, min: number, max: number): XYZ {
    if (!Array.isArray(value) || value.length !== 3) return fail();
    return [number(value[0], min, max), number(value[1], min, max), number(value[2], min, max)];
  }
  return value.map((raw): ComponentReference => {
    if (!raw || typeof raw !== "object") return fail();
    const { id, preset, visible, hostId } = raw;
    if (
      typeof id !== "string" ||
      !id ||
      id.length > 128 ||
      ids.has(id) ||
      typeof preset !== "string" ||
      !Object.hasOwn(COMPONENT_PRESETS, preset) ||
      typeof visible !== "boolean" ||
      (hostId !== undefined && (typeof hostId !== "string" || !hostId || hostId.length > 128))
    )
      return fail();
    ids.add(id);
    const record: ComponentReference = {
      id,
      preset: preset as ComponentPreset,
      visible,
      positionMm: triple(raw.positionMm, -10000, 10000),
      rotation: triple(raw.rotation, -360, 360),
      scale: number(raw.scale, 0.01, 10),
      opacity: number(raw.opacity, 0.05, 1),
    };
    if (hostId !== undefined) record.hostId = hostId;
    if (raw.gapMm !== undefined) {
      if (!hostId) return fail();
      record.gapMm = number(raw.gapMm, 0, 1000);
    }
    if (raw.envelopeStyle !== undefined) {
      if (raw.envelopeStyle !== "shaded" && raw.envelopeStyle !== "wireframe") return fail();
      record.envelopeStyle = raw.envelopeStyle;
    }
    if (raw.envelopeOpacity !== undefined)
      record.envelopeOpacity = number(raw.envelopeOpacity, 0.05, 1);
    if (raw.envelopes !== undefined) {
      if (!Array.isArray(raw.envelopes) || raw.envelopes.length > 12) return fail();
      const names = new Set<string>();
      record.envelopes = raw.envelopes.map((volume: ComponentEnvelopeVolume) => {
        if (
          !volume ||
          typeof volume.name !== "string" ||
          !volume.name.trim() ||
          volume.name.length > 64 ||
          names.has(volume.name)
        )
          return fail();
        names.add(volume.name);
        const placement = {
          name: volume.name,
          centerMm: triple(volume.centerMm, -1000, 1000),
          rotation: triple(volume.rotation, -360, 360),
          heightMm: number(volume.heightMm, 0.1, 1000),
        };
        if (volume.shape === "box")
          return {
            ...placement,
            shape: "box",
            widthMm: number(volume.widthMm, 0.1, 1000),
            depthMm: number(volume.depthMm, 0.1, 1000),
          };
        if (volume.shape !== "frustum") return fail();
        const bottomDiameterMm = number(volume.bottomDiameterMm, 0, 1000);
        const topDiameterMm = number(volume.topDiameterMm, 0, 1000);
        if (Math.max(bottomDiameterMm, topDiameterMm) < 0.1) return fail();
        return { ...placement, shape: "frustum", bottomDiameterMm, topDiameterMm };
      });
    }
    if (preset === "pcb") {
      const [width, thickness, depth] = triple(
        raw.dimensions ?? presetFor("pcb").dimensions,
        0.1,
        1000,
      );
      record.dimensions = [width, thickness, depth];
      if (raw.holes !== undefined) {
        if (!Array.isArray(raw.holes) || raw.holes.length > 4) return fail();
        const holes: ComponentHole[] = [];
        for (const hole of raw.holes) {
          if (!hole || typeof hole !== "object") return fail();
          const diameter = number(hole.diameter, 0.1, Math.min(width, depth));
          const radius = diameter / 2;
          const x = number(hole.x, -width / 2 + radius, width / 2 - radius);
          const z = number(hole.z, -depth / 2 + radius, depth / 2 - radius);
          if (
            Math.abs(x) + radius >= width / 2 ||
            Math.abs(z) + radius >= depth / 2 ||
            holes.some((h) => Math.hypot(h.x - x, h.z - z) <= (h.diameter + diameter) / 2)
          )
            return fail();
          holes.push({ x, z, diameter });
        }
        record.holes = holes;
      }
    } else if (raw.dimensions !== undefined || raw.holes !== undefined) return fail();
    return record;
  });
}

export type ConnectorMeasurements = {
  model: string;
  revision: string;
  sourceUrl: string;
  heightSourceUrl?: string;
  verification: "manufacturer-nominal";
  centre: [number | undefined, undefined, number | undefined];
  width?: number;
  height?: number;
};

export type FunctionalFeature = {
  id: string;
  name: string;
  type: "usb" | "hdmi" | "power" | "port" | "button";
  outward: XYZ;
  up: XYZ;
  source?: string;
  confidence: "user-measured" | "illustrative-location" | "manufacturer-partial";
  measurements?: ConnectorMeasurements;
};

export function functionalFeatures(preset: ComponentPreset): FunctionalFeature[] {
  const feature = (
    id: string,
    name: string,
    type: FunctionalFeature["type"],
    outward: XYZ,
    up: XYZ = [0, 1, 0],
  ): FunctionalFeature => ({
    id,
    name,
    type,
    outward,
    up,
    source: presetFor(preset).drawing,
    confidence: "illustrative-location",
  });
  function measured(
    item: FunctionalFeature,
    x: number,
    z: number,
    width: number,
    height?: number,
  ): FunctionalFeature {
    const board = presetFor(preset);
    return {
      ...item,
      confidence: "manufacturer-partial",
      measurements: {
        model: board.name,
        revision: preset === "pi4" ? "RP-008342-DS / RP-001185-MD-1" : "DevKitC V4",
        sourceUrl:
          preset === "pi4"
            ? "https://pip.raspberrypi.com/documents/RP-008342-DS"
            : "https://dl.espressif.com/dl/schematics/esp32_devkitc_v4_dimensions.dxf",
        heightSourceUrl: height === undefined ? undefined : board.drawing,
        verification: "manufacturer-nominal",
        centre: [x, undefined, z],
        width,
        height,
      },
    };
  }
  function pi5Position(item: FunctionalFeature, x?: number, z?: number): FunctionalFeature {
    const board = COMPONENT_PRESETS.pi5;
    return {
      ...item,
      confidence: "manufacturer-partial",
      measurements: {
        model: board.name,
        revision: board.revision,
        sourceUrl: board.drawing,
        verification: "manufacturer-nominal",
        centre: [x, undefined, z],
      },
    };
  }
  switch (preset) {
    case "pi4":
      return [
        measured(feature("usb3", "Pi 4 USB 3 stack", "usb", [1, 0, 0]), 45.5, 0.66, 13.82, 16),
        measured(feature("usb2", "Pi 4 USB 2 stack", "usb", [1, 0, 0]), 45.5, 19.39, 13.92, 16),
        measured(feature("hdmi0", "Pi 4 micro HDMI 0", "hdmi", [0, 0, 1]), -16.5, 29.43, 7.2, 3),
        measured(feature("hdmi1", "Pi 4 micro HDMI 1", "hdmi", [0, 0, 1]), -3, 29.43, 7.2, 3),
        measured(feature("power", "Pi 4 USB-C power", "power", [0, 0, 1]), -31.3, 29.25, 8.65, 3.2),
      ];
    case "pi5":
      return [
        pi5Position(feature("usb2", "Pi 5 USB 2 stack", "usb", [1, 0, 0]), 45.5, -19),
        pi5Position(feature("usb3", "Pi 5 USB 3 stack", "usb", [1, 0, 0]), 45.5, -1.1),
        pi5Position(feature("ethernet", "Pi 5 Ethernet", "port", [1, 0, 0]), undefined, 17.8),
        pi5Position(feature("power", "Pi 5 USB-C power", "power", [0, 0, 1]), -31.3),
        pi5Position(feature("hdmi0", "Pi 5 micro HDMI 0", "hdmi", [0, 0, 1]), -16.7),
        pi5Position(feature("hdmi1", "Pi 5 micro HDMI 1", "hdmi", [0, 0, 1]), -3.3),
        feature("microsd", "Pi 5 microSD", "port", [-1, 0, 0]),
      ];
    case "devkit":
      return [
        measured(feature("usb", "DevKitC Micro USB", "usb", [0, 0, 1]), -0.0254, 25.0756, 6.6),
      ];
    case "tactile":
      return [feature("actuator", "Tactile button", "button", [0, 1, 0], [0, 0, 1])];
    default:
      return [];
  }
}
