// Nominal Pi 4 USB 3 connector and four holes from the built-in preset.
// Y and fit allowances below are test inputs, not physical fit recommendations.
export function housingRecipe(componentId) {
  return {
    type: "house-component",
    componentId,
    parameters: {
      units: "mm",
      name: "USB housing",
      innerWidthMm: 100,
      innerDepthMm: 64,
      innerHeightMm: 30,
      wallThicknessMm: 3,
      floorThicknessMm: 3,
      cornerRadiusMm: 4,
      lid: { type: "friction-fit", clearanceMm: 0.3, lipDepthMm: 4, thicknessMm: 3 },
    },
    gapMm: 5.5,
    mounting: { outerDiameterMm: 6, boreDiameterMm: 2 },
    openings: [
      {
        featureId: "usb3",
        measurements: { y: 9, shape: "rectangle", horizontal: 0.4, vertical: 0.4, cable: 0.3 },
      },
    ],
  };
}
