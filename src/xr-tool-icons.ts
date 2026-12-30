// One set of contours for the headset canvas and the small SVGs in Controller tips.
// Coordinates are centered on a 60 × 60 box. Holes use even-odd fill so the actual
// button background stays visible in every selection and highlight state.
type Pen = Pick<
  CanvasPath,
  "moveTo" | "lineTo" | "quadraticCurveTo" | "bezierCurveTo" | "closePath"
>;
type Contour = (pen: Pen) => void;
type ToolIcon = { solid: Contour; lines?: Contour };
const lineWidth = 5;

const toolIcons = {
  clay: {
    solid(p) {
      p.moveTo(-26, 10);
      p.bezierCurveTo(-26, 3, -19, 0, -16, -9);
      p.bezierCurveTo(-12, -22, -1, -24, 8, -18);
      p.bezierCurveTo(14, -13, 13, -7, 21, -2);
      p.bezierCurveTo(28, 4, 28, 14, 20, 18);
      p.bezierCurveTo(8, 23, -14, 22, -22, 17);
      p.quadraticCurveTo(-26, 15, -26, 10);
      p.closePath();
      // Thumb impression.
      p.moveTo(-14, 0);
      p.bezierCurveTo(-11, -10, -4, -12, 4, -9);
      p.quadraticCurveTo(8, -7, 11, -8);
      p.bezierCurveTo(15, -8, 12, -1, 5, -2);
      p.bezierCurveTo(-3, -4, -6, -6, -10, 2);
      p.quadraticCurveTo(-14, 5, -14, 0);
      p.closePath();
    },
  },
  smooth: {
    solid(p) {
      p.moveTo(-26, 9);
      p.bezierCurveTo(-15, 9, -10, 0, 1, 0);
      p.bezierCurveTo(12, 0, 16, 6, 26, 6);
      p.lineTo(26, 19);
      p.bezierCurveTo(14, 19, 11, 13, 1, 13);
      p.bezierCurveTo(-9, 13, -14, 22, -26, 22);
      p.closePath();
      p.moveTo(14, -27);
      p.quadraticCurveTo(15, -16, 27, -15);
      p.quadraticCurveTo(15, -13, 14, -3);
      p.quadraticCurveTo(12, -13, 1, -15);
      p.quadraticCurveTo(12, -16, 14, -27);
      p.closePath();
    },
    lines(p) {
      p.moveTo(-23, -2);
      p.bezierCurveTo(-14, -3, -10, -10, -3, -10);
    },
  },
  flatten: {
    solid(p) {
      p.moveTo(-27, 20);
      p.quadraticCurveTo(-22, 19, -19, 10);
      p.quadraticCurveTo(-16, 3, -10, 3);
      p.lineTo(10, 3);
      p.quadraticCurveTo(16, 3, 19, 10);
      p.quadraticCurveTo(22, 19, 27, 20);
      p.lineTo(27, 23);
      p.lineTo(-27, 23);
      p.closePath();
    },
    lines(p) {
      p.moveTo(0, -25);
      p.lineTo(0, -6);
      p.moveTo(-9, -15);
      p.lineTo(0, -6);
      p.lineTo(9, -15);
    },
  },
  inflate: {
    solid(p) {
      p.moveTo(-27, 18);
      p.bezierCurveTo(-16, 18, -19, -2, 0, -2);
      p.bezierCurveTo(19, -2, 16, 18, 27, 18);
      p.lineTo(27, 23);
      p.lineTo(-27, 23);
      p.closePath();
    },
    lines(p) {
      p.moveTo(0, -11);
      p.lineTo(0, -25);
      p.moveTo(-6, -19);
      p.lineTo(0, -25);
      p.lineTo(6, -19);
      for (const side of [-1, 1]) {
        p.moveTo(15 * side, -4);
        p.lineTo(25 * side, -14);
        p.moveTo(16 * side, -14);
        p.lineTo(25 * side, -14);
        p.lineTo(25 * side, -5);
      }
    },
  },
  stamp: {
    solid(p) {
      p.moveTo(-6, -6);
      p.bezierCurveTo(-6, -10, -11, -13, -11, -18);
      p.bezierCurveTo(-11, -30, 11, -30, 11, -18);
      p.bezierCurveTo(11, -13, 6, -10, 6, -6);
      p.quadraticCurveTo(6, -2, 12, -2);
      p.lineTo(15, -2);
      p.quadraticCurveTo(23, -2, 23, 6);
      p.lineTo(23, 12);
      p.lineTo(-23, 12);
      p.lineTo(-23, 6);
      p.quadraticCurveTo(-23, -2, -15, -2);
      p.lineTo(-12, -2);
      p.quadraticCurveTo(-6, -2, -6, -6);
      p.closePath();
    },
    lines(p) {
      p.moveTo(-19, 22);
      p.lineTo(19, 22);
    },
  },
  move: {
    // Pull one patch to the side. Keep the ends of the surface anchored.
    solid(p) {
      p.moveTo(-27, 14);
      p.bezierCurveTo(-12, 14, -10, 2, 3, -4);
      p.quadraticCurveTo(11, -8, 10, 1);
      p.bezierCurveTo(8, 12, 15, 14, 27, 14);
      p.lineTo(27, 22);
      p.lineTo(-27, 22);
      p.closePath();
    },
    lines(p) {
      p.moveTo(12, -11);
      p.lineTo(24, -24);
      p.moveTo(11, -24);
      p.lineTo(24, -24);
      p.lineTo(24, -11);
    },
  },
  tube: {
    solid(p) {
      p.moveTo(-24, 13);
      p.lineTo(-24, 1);
      p.bezierCurveTo(-24, -13, -15, -22, 0, -22);
      p.lineTo(16, -22);
      p.bezierCurveTo(29, -22, 29, -1, 16, -1);
      p.lineTo(3, -1);
      p.quadraticCurveTo(-2, -1, -2, 5);
      p.lineTo(-2, 13);
      p.bezierCurveTo(-2, 27, -24, 27, -24, 13);
      p.closePath();
      p.moveTo(-19, 13);
      p.bezierCurveTo(-19, 6, -7, 6, -7, 13);
      p.bezierCurveTo(-7, 20, -19, 20, -19, 13);
      p.closePath();
    },
  },
  transform: {
    solid(p) {
      p.moveTo(-8, -4);
      p.quadraticCurveTo(-8, -8, -4, -8);
      p.lineTo(4, -8);
      p.quadraticCurveTo(8, -8, 8, -4);
      p.lineTo(8, 4);
      p.quadraticCurveTo(8, 8, 4, 8);
      p.lineTo(-4, 8);
      p.quadraticCurveTo(-8, 8, -8, 4);
      p.closePath();
    },
    lines(p) {
      for (const [x, y] of [
        [0, 1],
        [1, 0],
        [0, -1],
        [-1, 0],
      ]) {
        p.moveTo(14 * x, 14 * y);
        p.lineTo(26 * x, 26 * y);
        p.moveTo(19 * x - 7 * y, 19 * y + 7 * x);
        p.lineTo(26 * x, 26 * y);
        p.lineTo(19 * x + 7 * y, 19 * y - 7 * x);
      }
    },
  },
  cut: {
    solid(p) {
      p.moveTo(-1, -18);
      p.lineTo(-14, 18);
      p.lineTo(-17, 18);
      p.quadraticCurveTo(-26, 18, -26, 9);
      p.lineTo(-26, -9);
      p.quadraticCurveTo(-26, -18, -17, -18);
      p.closePath();
      p.moveTo(1, 18);
      p.lineTo(14, -18);
      p.lineTo(17, -18);
      p.quadraticCurveTo(26, -18, 26, -9);
      p.lineTo(26, 9);
      p.quadraticCurveTo(26, 18, 17, 18);
      p.closePath();
    },
    lines(p) {
      p.moveTo(-9, 25);
      p.lineTo(9, -25);
    },
  },
} satisfies Record<string, ToolIcon>;

type ToolName = keyof typeof toolIcons;

/** The caller supplies the transform, colour and round joins used by the other menu icons. */
export function drawVRToolIcon(ctx: CanvasRenderingContext2D, id: string): boolean {
  if (id === "paint" || id === "mask") {
    const c = ctx;
    c.beginPath();
    if (id === "paint") {
      c.moveTo(-6, 6);
      c.lineTo(12, -22);
      c.quadraticCurveTo(18, -28, 23, -22);
      c.quadraticCurveTo(27, -18, 21, -12);
      c.lineTo(0, 12);
      c.closePath();
      c.moveTo(-7, 8);
      c.bezierCurveTo(-23, 7, -12, 23, -27, 25);
      c.bezierCurveTo(-10, 31, 5, 23, 0, 13);
      c.closePath();
    } else {
      // A half-shaded shield communicates painted protection at headset scale.
      c.moveTo(0, -26);
      c.lineTo(-21, -20);
      c.lineTo(-21, -2);
      c.bezierCurveTo(-21, 12, -9, 21, 0, 26);
      c.closePath();
      c.save();
      c.globalAlpha = 0.32;
      c.fill();
      c.restore();
      c.beginPath();
      c.moveTo(0, -26);
      c.lineTo(21, -20);
      c.lineTo(21, -2);
      c.bezierCurveTo(21, 12, 9, 21, 0, 26);
      c.bezierCurveTo(-9, 21, -21, 12, -21, -2);
      c.lineTo(-21, -20);
      c.closePath();
      c.moveTo(0, -23);
      c.lineTo(0, 21);
    }
    c.stroke();
    return true;
  }
  if (!Object.hasOwn(toolIcons, id)) return false;
  const icon: ToolIcon = toolIcons[id as ToolName];
  ctx.beginPath();
  icon.solid(ctx);
  ctx.fill("evenodd");
  if (icon.lines) {
    ctx.lineWidth = lineWidth;
    ctx.beginPath();
    icon.lines(ctx);
    ctx.stroke();
  }
  return true;
}

function svgPath(draw: Contour): string {
  let d = "";
  draw({
    moveTo: (x, y) => {
      d += `M${x} ${y}`;
    },
    lineTo: (x, y) => {
      d += `L${x} ${y}`;
    },
    quadraticCurveTo: (...v) => {
      d += `Q${v.join(" ")}`;
    },
    bezierCurveTo: (...v) => {
      d += `C${v.join(" ")}`;
    },
    closePath: () => {
      d += "Z";
    },
  });
  return d;
}

export function vrToolTipIcon(id: ToolName): string {
  const { solid, lines }: ToolIcon = toolIcons[id];
  const accents = lines ? `<path d="${svgPath(lines)}" stroke-width="${lineWidth}"/>` : "";
  return `<svg aria-hidden="true" viewBox="-30 -30 60 60"><path d="${svgPath(solid)}" fill="currentColor" fill-rule="evenodd" stroke="none"/>${accents}</svg>`;
}
