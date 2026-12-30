import type { MenuContent } from "./xr-menu-model";

/** Canvas-space design tokens. Physical UI scaling is applied to UI roots only. */
export const VR_UI = Object.freeze({
  panel: "#17242c",
  card: "#233640",
  hover: "#365e6c",
  selected: "#294d44",
  border: "#718b94",
  text: "#f0f5f2",
  muted: "#bbccc9",
  disabled: "#9caeb4",
  accent: "#b2e5ce",
  warning: "#ffd287",
  radius: 24,
  heading: 46,
  label: 32,
  value: 36,
  detail: 28,
  footer: 28,
  radial: 30,
  control: 38,
});
// Physical hand colours shared by the controller indicators and first-run diagrams.
export const XR_HAND_COLOURS = Object.freeze({ left: "#63c8ee", right: "#efb665" });

export const VR_UI_SCALES = Object.freeze({ normal: 1.25, large: 1.35 });
/** A shared page counter with large, fixed aim targets on either side. */
export function addVRPagination(
  buttons: MenuContent["buttons"],
  labels: MenuContent["labels"],
  current: number,
  pages: number,
  previousId: string,
  nextId: string,
): void {
  buttons.push(
    {
      id: previousId,
      label: "‹",
      hint: "Previous page",
      disabledReason: "First page",
      rect: { x: 616, y: 140, width: 148, height: 78 },
      disabled: current === 0,
    },
    {
      id: nextId,
      label: "›",
      hint: "Next page",
      disabledReason: "Last page",
      rect: { x: 964, y: 140, width: 148, height: 78 },
      disabled: current === pages - 1,
    },
  );
  labels.push({
    text: `Page ${current + 1} / ${pages}`,
    x: 764,
    y: 162,
    width: 200,
    height: 40,
    centered: true,
  });
}
export type VRUIScale = keyof typeof VR_UI_SCALES;
export function validateVRUIScale(value: unknown): VRUIScale {
  if (value === "small") return "normal"; // Migrate saved projects from the retired Small setting.
  if (value !== "normal" && value !== "large") throw new Error("Invalid VR UI scale.");
  return value;
}
export type TextBox = { x: number; y: number; width: number; height: number };
export type TextLine = { text: string; x: number; y: number; width: number; height: number };
function widthOf(ctx: CanvasRenderingContext2D, text: string, fontSize: number): number {
  const width = ctx.measureText?.(text)?.width;
  return typeof width === "number" && Number.isFinite(width)
    ? width
    : text.length * fontSize * 0.56;
}
/** Fixed-size wrapping/ellipsis: never horizontally squeeze fonts or draw outside a box.
 * Returns the exact layout for bounds tests, accessible preview fixtures and diagnostics. */
export function layoutVRText(
  ctx: CanvasRenderingContext2D,
  text: string,
  box: TextBox,
  size: number,
  lineHeight = size * 1.15,
): TextLine[] {
  const rows: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    if (!word) continue;
    const candidate = line ? `${line} ${word}` : word;
    if (widthOf(ctx, candidate, size) <= box.width) {
      line = candidate;
      continue;
    }
    if (line) {
      rows.push(line);
      line = "";
    }
    let fragment = "";
    for (const ch of word) {
      if (fragment && widthOf(ctx, fragment + ch, size) > box.width) {
        rows.push(fragment);
        fragment = "";
      }
      fragment += ch;
    }
    line = fragment;
  }
  if (line) rows.push(line);
  const count = Math.max(0, Math.floor((box.height + 1e-6) / lineHeight)),
    visible = rows.slice(0, count);
  if (rows.length > count && count) {
    let last = visible[count - 1];
    while (last && widthOf(ctx, last + "…", size) > box.width) last = last.slice(0, -1);
    visible[count - 1] = last + "…";
  }
  return visible.map((text, i) => ({
    text,
    x: box.x,
    y: box.y + i * lineHeight,
    width: widthOf(ctx, text, size),
    height: lineHeight,
  }));
}
export function drawVRText(
  ctx: CanvasRenderingContext2D,
  text: string,
  box: TextBox,
  size: number,
  colour: string = VR_UI.text,
  bold = false,
  align: "left" | "center" = "left",
): TextLine[] {
  ctx.font = `${bold ? "600 " : size <= VR_UI.detail ? "500 " : ""}${size}px sans-serif`;
  ctx.fillStyle = colour;
  ctx.textAlign = align;
  ctx.textBaseline = "top";
  const lines = layoutVRText(ctx, text, box, size, size * 1.05);
  for (const line of lines)
    ctx.fillText(line.text, align === "center" ? box.x + box.width / 2 : line.x, line.y);
  return lines;
}

/** Centre the visible stack. A second line only takes space when the caption wraps. */
export function drawVRIconLabel(
  ctx: CanvasRenderingContext2D,
  box: TextBox,
  label: string,
  fontSize: number,
  colour: string,
  iconSize: number,
  drawIcon: (x: number, y: number, size: number) => void,
): void {
  const padding = 6,
    gap = label ? Math.round(fontSize / 4) : 0,
    lineHeight = fontSize * 1.05,
    available = box.height - 2 * padding - gap,
    x = box.x + box.width / 2;
  ctx.font = `600 ${fontSize}px sans-serif`;
  const lines = layoutVRText(
    ctx,
    label,
    { x: 0, y: 0, width: box.width - 8, height: Math.min(2 * lineHeight, available - fontSize) },
    fontSize,
    lineHeight,
  );
  const captionHeight = lines.length * lineHeight,
    size = Math.max(0, Math.min(iconSize, box.width - 2 * padding, available - captionHeight)),
    top = box.y + (box.height - size - gap - captionHeight) / 2;
  ctx.save();
  drawIcon(x, top + size / 2, size);
  ctx.restore();
  ctx.fillStyle = colour;
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  for (const line of lines) ctx.fillText(line.text, x, top + size + gap + line.y);
}

/** Centre a shortcut as a single unit, including two-line names in narrow slots. */
export function drawVRInlineIconLabel(
  ctx: CanvasRenderingContext2D,
  box: TextBox,
  label: string,
  colour: string,
  drawIcon: (x: number, y: number, size: number) => void,
  fontSize: number = VR_UI.detail,
  size = 36,
): void {
  const gap = 8,
    cy = box.y + box.height / 2;
  ctx.font = `600 ${fontSize}px sans-serif`;
  const lineHeight = fontSize * 1.05;
  const rows = layoutVRText(
    ctx,
    label,
    {
      x: 0,
      y: 0,
      width: box.width - size - gap - 8,
      height: Math.min(2 * lineHeight, box.height),
    },
    fontSize,
    lineHeight,
  );
  const width = Math.max(0, ...rows.map((row) => row.width));
  const x = box.x + (box.width - size - gap - width) / 2;
  ctx.save();
  drawIcon(x + size / 2, cy, size);
  ctx.restore();
  ctx.fillStyle = colour;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  for (const row of rows)
    ctx.fillText(row.text, x + size + gap, cy + row.y - ((rows.length - 1) * lineHeight) / 2);
}

/** Reserve room for the value before wrapping a long name. The hit box never changes. */
export function drawVRCardText(
  ctx: CanvasRenderingContext2D,
  box: TextBox,
  label: string,
  detail: string | undefined,
  size: number,
  colour: string,
  detailColour: string,
  align: "left" | "center" = "center",
  vertical: "middle" | "bottom" = "middle",
): void {
  const step = size * 1.05,
    subStep = VR_UI.detail * 1.05;
  const gap = detail ? Math.max(4, Math.min(14, (box.height - step - subStep) / 3)) : 0;
  const space = box.height - 8;
  ctx.font = `600 ${size}px sans-serif`;
  const lines = layoutVRText(
    ctx,
    label,
    {
      ...box,
      height: Math.max(step, space - (detail ? gap + subStep : 0)),
    },
    size,
    step,
  );
  ctx.font = `500 ${VR_UI.detail}px sans-serif`;
  const secondary = detail
    ? layoutVRText(
        ctx,
        detail,
        {
          ...box,
          height: Math.max(subStep, space - lines.length * step - gap),
        },
        VR_UI.detail,
        subStep,
      )
    : [];
  const blockHeight = lines.length * step + gap + secondary.length * subStep;
  let top = box.y + (box.height - blockHeight) * (vertical === "bottom" ? 1 : 0.5);
  const x = align === "center" ? box.x + box.width / 2 : box.x;
  ctx.textAlign = align;
  ctx.textBaseline = "top";
  ctx.font = `600 ${size}px sans-serif`;
  ctx.fillStyle = colour;
  for (const line of lines) {
    ctx.fillText(line.text, x, top);
    top += step;
  }
  ctx.font = `500 ${VR_UI.detail}px sans-serif`;
  ctx.fillStyle = detailColour;
  for (const line of secondary) {
    ctx.fillText(line.text, x, top + gap);
    top += subStep;
  }
}

export function roundedVRRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number = VR_UI.radius,
): void {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}
export function paintVRPanel(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  ctx.clearRect(0, 0, width, height);
  roundedVRRect(ctx, 4, 4, width - 8, height - 8, 32);
  ctx.fillStyle = VR_UI.panel;
  ctx.fill();
  ctx.strokeStyle = VR_UI.border;
  ctx.lineWidth = 2;
  ctx.stroke();
}
export function vrControlStyle(disabled = false, hover = false, selected = false, active = false) {
  return {
    fill: disabled
      ? "#263138"
      : active
        ? "#427465"
        : hover
          ? VR_UI.hover
          : selected
            ? VR_UI.selected
            : VR_UI.card,
    stroke: disabled
      ? VR_UI.disabled
      : active || hover
        ? VR_UI.text
        : selected
          ? VR_UI.accent
          : VR_UI.border,
    text: disabled ? VR_UI.disabled : VR_UI.text,
    lineWidth: selected ? 6 : !disabled && (active || hover) ? 4 : 2,
  };
}
