export const pi5Parameters = {
  units: "mm",
  name: "Pi 5 enclosure",
  innerWidthMm: 90,
  innerDepthMm: 61,
  innerHeightMm: 28,
  wallThicknessMm: 2.4,
  floorThicknessMm: 2.4,
  cornerRadiusMm: 3,
  lid: { type: "friction-fit", clearanceMm: 0.35, lipDepthMm: 3, thicknessMm: 2.4 },
};
const opening = (name, wall, uMm, vMm, widthMm, heightMm) => ({
  kind: "cutout",
  name,
  anchor: `enclosure.base.wall.${wall}`,
  shape: "rectangle",
  uMm,
  vMm,
  widthMm,
  heightMm,
  insetMm: 0,
});
// Port and ventilation cutouts are illustrative placements for the integration fixture, not measured envelopes.
export const pi5Features = [
  {
    kind: "mounting",
    name: "Pi 5 mounting",
    anchor: "enclosure.base.floor",
    centresMm: [
      [-39, -24.5],
      [-39, 24.5],
      [19, -24.5],
      [19, 24.5],
    ],
    outerDiameterMm: 5.4,
    boreDiameterMm: 2.3,
    heightMm: 4,
    floorOffsetMm: 0,
  },
  opening("USB and Ethernet", "right", 0, 13, 52, 18),
  opening("USB-C", "front", -31, 8, 11, 5),
  opening("Dual micro HDMI", "front", -10, 8, 22, 5),
  opening("microSD", "left", 0, 3, 15, 4),
  opening("Vent 1", "back", -24, 14, 12, 3),
  opening("Vent 2", "back", 0, 14, 12, 3),
  opening("Vent 3", "back", 24, 14, 12, 3),
];
