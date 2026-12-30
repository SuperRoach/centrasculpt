// Clockwise from twelve o’clock, then left to right under the ring.
// Keep each explanation in the article so it also works with scripts turned off.
const tools = [
  ["Clay", "Build up a cheek with Add or carve a dimple with Subtract. Options includes placement, Steady, Straight Line, spacing and quality.", "brushes.html"],
  ["Smooth", "Soften a ridge or blend two strokes. Try a low strength first to keep the shape underneath.", "brushes.html"],
  ["Flatten", "Give a figure a flat base. Brush across the bumps you want to level.", "brushes.html"],
  ["Inflate", "Puff out a cheek or round out a belly. Use short strokes to build up the curve.", "brushes.html"],
  ["Stamp", "Press a shape into the clay. In Options, pick a shape, set its size and choose a single stamp or a continuous trail.", "move-tube-stamp.html"],
  ["Move", "Pull part of a surface. The Move Tool remembers your last choice, such as Free Move or Elastic Move. Release the trigger to finish the edit.", "#move-variant"],
  ["Tube", "Draw a tube along a path. Open Options to choose a target or edit the points along the tube.", "move-tube-stamp.html"],
  ["Transform", "Move, rotate or scale the whole layer. Transform Layer includes snapping and a reset that asks for confirmation.", "precision.html"],
  ["Cut", "Split clay with a plane. Set the direction, offset, scope and tilt, then choose Preview Plane. Check both pieces before you apply or cancel the cut.", "booleans-arrays.html"],
];

const shortcuts = [
  ["mask", "Mask", "Protect the eyes while you sculpt the cheeks. Open Options to paint or erase protection and adjust its overlay.", "paint.html"],
  ["paint", "Paint", "Colour the surface. Open Options to pick a swatch, or double-tap A or X to erase back to the layer colour.", "paint.html"],
  ["snap", "Snap 15°", "Step the direction of a straight line or the angle of a Move rotation by 15°. The icon dims when this setting has no effect.", "precision.html"],
  ["layers", "Layers", "Choose a layer, hide it or lock it. Holding the Support stick down opens the same list.", "#section-5"],
  ["references", "References", "Place an image or mesh beside the clay. If a reference is locked, choose Unlock before you move it.", "references.html"],
  ["options", "Options", "Adjust the current tool. Keep holding the stick while using this shortcut. For a panel that stays open, tap A or X with the stick centred.", "#keep-options-open"],
  ["world", "World", "Open World Settings for lighting, the turntable and preferences. Choose Lighting → Inspection Light to move a light around your sculpt.", "lighting.html"],
  ["build", "Build", "Make a box, measure a gap or inspect a thin wall. You can also set units and enter exact dimensions.", "#section-4"],
  ["project", "Project", "Browse projects in VR. Look for Exits VR before choosing a browser action. Project → My Shapes opens your saved shapes in the browser.", "projects.html#personal-shapes"],
  ["resize", "Menu size", "Switch between Standard and Large. This changes the size of the controls and leaves the clay at the same scale.", "quest.html"],
  ["pin", "Pin section", "Save a shortcut to a section you use often. Once you’ve pinned one, point here to see its name.", "#favourite"],
];

export function paletteGuide() {
  const controls = 'type="button" aria-pressed="false" aria-controls="wheel-detail"';
  const panel = (id, [name, explanation, link]) =>
    `<section data-wheel-panel="${id}"><h3>${name}</h3><p>${explanation}</p><a href="${link}">More about ${name} →</a></section>`;
  return `<div class="wheel-guide">
    <div class="wheel-buttons" role="group" aria-label="Tool palette, clockwise from Clay">
      <img src="palette/ring.png" width="1728" height="1728" alt="Clay has the tick at the top. Smooth has the small triangle one place clockwise.">
      ${tools.map(([name], i) => `<button ${controls} data-wheel="${i}" style="--angle:${i * 40}deg"><span>${name}</span></button>`).join("")}
    </div>
    <div class="wheel-shortcuts" role="group" aria-label="Lower shortcuts, left to right">
      ${shortcuts.map(([id, name]) => `<button ${controls} data-shortcut="${id}"><img src="palette/${id}.png" width="208" height="208" alt="${name}"></button>`).join("")}
    </div>
    <div id="wheel-detail" aria-live="polite" aria-atomic="true">
      ${tools.map((tool, i) => panel(i, tool)).join("")}
      ${shortcuts.map(([id, ...tool]) => panel(id, tool)).join("")}
    </div>
  </div>`;
}
