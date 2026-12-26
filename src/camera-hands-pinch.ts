type Point = { x: number; y: number; z: number };
export type HandPinch = { x: number; y: number; gap: number };

// MediaPipe normalizes x and y independently. Measure spans in pixels so
// turning a phone or changing the crop doesn't turn an open hand into a pinch.
export function measurePinch(
  landmarks: Point[],
  world: Point[],
  width: number,
  height: number,
): HandPinch | undefined {
  const thumb = landmarks[4],
    index = landmarks[8];
  if (!thumb || !index || !landmarks[0] || !landmarks[9] || !landmarks[5] || !landmarks[17]) return;
  const x = (thumb.x + index.x) / 2,
    y = (thumb.y + index.y) / 2;
  if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) return;
  const pixels = (a: number, b: number) =>
    Math.hypot(
      (landmarks[a].x - landmarks[b].x) * width,
      (landmarks[a].y - landmarks[b].y) * height,
    );
  const palm = Math.max(pixels(0, 9), pixels(5, 17));
  if (palm < 12) return;
  let gap = pixels(4, 8) / palm;
  // Reject fingertips that only overlap in projection. World landmarks
  // can be noisy, so allow more separation in depth than on screen.
  if (world[4] && world[8] && world[0] && world[9]) {
    const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
    gap = Math.max(gap, (0.65 * distance(world[4], world[8])) / distance(world[0], world[9]));
  }
  if (Number.isFinite(gap)) return { x, y, gap };
}
