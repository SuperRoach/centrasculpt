import type { OnboardingAction, OnboardingFrame } from "./xr-onboarding-view";
import type { LessonAction } from "./xr-practice-lesson";
import {
  drawVRText,
  roundedVRRect,
  type TextBox,
  VR_UI,
  vrControlStyle,
  XR_HAND_COLOURS,
} from "./xr-ui-style";

type Canvas = CanvasRenderingContext2D;
export type Target = TextBox & { id: OnboardingAction };
export type Cue = "trigger" | "hold" | "grip" | "size" | "wheel" | "undo";
const { panel, text, muted, accent, border } = VR_UI;

function box(ctx: Canvas, rect: TextBox, fill: string, stroke?: string, lineWidth = 3) {
  roundedVRRect(ctx, rect.x, rect.y, rect.width, rect.height);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  }
}

function disc(ctx: Canvas, x: number, y: number, radius: number, fill: string) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, 2 * Math.PI);
  ctx.fillStyle = fill;
  ctx.fill();
}

function label(
  ctx: Canvas,
  value: string,
  x: number,
  y: number,
  size: number,
  colour: string = text,
) {
  ctx.font = `600 ${size}px sans-serif`;
  ctx.fillStyle = colour;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(value, x, y);
}

function arrow(ctx: Canvas, x: number, y: number, rotation: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotation);
  ctx.beginPath();
  ctx.moveTo(-10, -10);
  ctx.lineTo(0, 0);
  ctx.lineTo(-10, 10);
  ctx.stroke();
  ctx.restore();
}

// The stick and grip sit towards the thumb on both controllers.
function controller(ctx: Canvas, left: boolean, colour: string, cue?: Cue) {
  ctx.save();
  if (!left) ctx.scale(-1, 1);
  ctx.rotate(0.18);
  box(ctx, { x: -27, y: -23, width: 48, height: 104 }, colour);
  box(ctx, { x: 14, y: 13, width: 13, height: 36 }, cue === "grip" ? accent : border);
  disc(ctx, 0, -23, 43, colour);
  disc(ctx, 0, -23, 36, panel);
  disc(ctx, 13, -25, 15, colour);
  disc(ctx, 13, -25, 10, VR_UI.card);
  disc(ctx, -14, -36, 7, colour);
  disc(ctx, -18, -15, 7, colour);
  ctx.lineWidth = 9;
  ctx.strokeStyle = accent;
  ctx.beginPath();
  if (cue === "trigger" || cue === "hold") ctx.arc(0, -23, 52, -2.3, -0.84);
  if (cue === "grip") {
    ctx.moveTo(36, 11);
    ctx.lineTo(36, 52);
  }
  ctx.stroke();
  ctx.restore();
  if (cue === "size" || cue === "undo" || cue === "wheel") {
    const x = left ? 17 : -17;
    disc(ctx, x, -22, 12, accent);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(x, cue === "undo" ? -22 : -71);
    if (cue === "undo") ctx.lineTo(-71, -22);
    else ctx.lineTo(x, cue === "wheel" ? -22 : 24);
    ctx.stroke();
    if (cue === "undo") arrow(ctx, -71, -22, Math.PI);
    else {
      arrow(ctx, x, -71, -Math.PI / 2);
      if (cue === "size") arrow(ctx, x, 24, Math.PI / 2);
    }
  }
}

function diagram(
  ctx: Canvas,
  x: number,
  left: boolean,
  tool: boolean,
  shortcuts: HTMLCanvasElement,
) {
  ctx.save();
  ctx.translate(x, 392);
  const colour = tool ? XR_HAND_COLOURS[left ? "left" : "right"] : muted;
  controller(ctx, left, colour);
  ctx.strokeStyle = colour;
  ctx.lineWidth = 6;
  ctx.beginPath();
  if (tool) {
    const tipX = left ? 27 : -27;
    ctx.moveTo(tipX / 2, -74);
    ctx.lineTo(tipX, -111);
    ctx.stroke();
    disc(ctx, tipX, -111, 13, colour);
    disc(ctx, tipX - 20, -125, 5, colour);
    disc(ctx, tipX + 20, -129, 7, colour);
  } else {
    // Centre the guide on the controller face without mirroring its arrows.
    // Undo stays on the left regardless of which hand holds Support.
    ctx.drawImage(shortcuts, (left ? 4 : -4) - 128, -23 - 128, 256, 256);
  }
  label(ctx, tool ? "Tool" : "Support", 0, 131, 39, colour);
  label(ctx, tool ? "Sculpt" : "Turn", 0, 180, 34, text);
  ctx.restore();
}

const labels: Record<LessonAction, string> = {
  exit: "Exit",
  more: "Learn more",
  finish: "Finish",
  smooth: "Smooth",
  size: "Brush size",
  undo: "Undo",
  save: "Save a copy",
  return: "Leave without saving",
  retry: "Retry",
};

/** Paint the controls and return their exact canvas-space hit areas. */
export function paintOnboarding(
  ctx: Canvas,
  { step, prompt, actions, reward }: OnboardingFrame,
  hover: OnboardingAction | null,
  shortcuts: HTMLCanvasElement,
): Target[] {
  ctx.clearRect(0, 0, 1280, 640);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  if (step === "choose") {
    box(ctx, { x: 198, y: 6, width: 884, height: 108 }, panel);
    label(ctx, "Which hand do you sculpt with?", 640, 42, VR_UI.heading);
    label(ctx, "Point and press either trigger", 640, 86, VR_UI.label, muted);
    return (["left", "right"] as const).map((id, i) => {
      const target = { id, x: 16 + i * 640, y: 132, width: 608, height: 486 };
      const colour = XR_HAND_COLOURS[id];
      const focused = hover === id;
      const background =
        id === "left" ? (focused ? "#225571" : "#16394e") : focused ? "#674827" : "#483526";
      box(ctx, target, background, focused ? text : colour, focused ? 10 : 4);
      diagram(ctx, target.x + 158, true, id === "left", shortcuts);
      diagram(ctx, target.x + 450, false, id === "right", shortcuts);
      box(ctx, { x: target.x + 24, y: 156, width: 560, height: 77 }, colour);
      label(ctx, id === "left" ? "Left hand" : "Right hand", target.x + 304, 196, 46, panel);
      return target;
    });
  }
  if (step === "invite") {
    const colour = hover === "start" ? text : accent;
    disc(ctx, 640, 277, 91, panel);
    disc(ctx, 640, 277, 78, colour);
    label(ctx, "?", 640, 288, 134, panel);
    const caption = { x: 477, y: 379, width: 326, height: 75 };
    box(ctx, caption, panel, colour);
    label(ctx, "Try the tutorial", 640, 418, VR_UI.control, colour);
    return [
      { id: "start", x: 549, y: 186, width: 182, height: 193 },
      { id: "start", ...caption },
    ];
  }

  const single = actions.length === 1;
  const top = single ? 236 : 196;
  box(ctx, { x: 30, y: top, width: 1220, height: 640 - top * 2 }, panel, border);
  const middle = top + (single ? 84 : 69);
  disc(ctx, 111, middle, 44, reward ? accent : VR_UI.selected);
  ctx.strokeStyle = reward ? panel : accent;
  ctx.lineWidth = 8;
  ctx.beginPath();
  if (reward) {
    ctx.moveTo(90, middle);
    ctx.lineTo(105, middle + 15);
    ctx.lineTo(133, middle - 15);
  } else {
    disc(ctx, 96, middle - 10, 6, accent);
    disc(ctx, 126, middle - 10, 6, accent);
    ctx.beginPath();
    ctx.arc(111, middle, 22, 0.56, Math.PI - 0.56);
  }
  ctx.stroke();
  const lines = prompt.split("\n");
  const y = middle - 24 * lines.length;
  lines.forEach((line, i) => {
    drawVRText(
      ctx,
      line,
      { x: 180, y: y + i * 48, width: 836, height: 47 },
      40,
      i === 0 ? text : accent,
      i === 0,
    );
  });
  const width = (1180 - 20 * (actions.length - 1)) / actions.length;
  return actions.map((id, i) => {
    const target = single
      ? { id, x: 1026, y: 269, width: 184, height: 102 }
      : { id, x: 50 + i * (width + 20), y: 332, width, height: 92 };
    const style = vrControlStyle(false, hover === id, id === "save" || id === "more");
    box(ctx, target, style.fill, style.stroke, style.lineWidth);
    label(ctx, labels[id], target.x + target.width / 2, target.y + target.height / 2 + 2, 34);
    return target;
  });
}

export function paintCue(ctx: Canvas, left: boolean, cue: Cue, action: string) {
  const hand = left ? "Left" : "Right";
  const colour = XR_HAND_COLOURS[left ? "left" : "right"];
  const control =
    cue === "grip" ? "grip" : cue === "trigger" || cue === "hold" ? "trigger" : "stick";
  ctx.clearRect(0, 0, 448, 192);
  box(
    ctx,
    { x: 4, y: 4, width: 440, height: 184 },
    cue === "hold" ? VR_UI.selected : panel,
    colour,
    6,
  );
  ctx.save();
  ctx.translate(left ? 365 : 83, 96);
  ctx.scale(0.86, 0.86);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  controller(ctx, left, colour, cue);
  ctx.restore();
  const x = left ? 157 : 291;
  label(ctx, `${hand} ${control}`, x, 65, 41, colour);
  label(ctx, action, x, 124, 38);
}

/** Outline keeps the tip visible against light clay and dark environments. */
export function paintPointer(ctx: Canvas, left: boolean) {
  ctx.clearRect(0, 0, 256, 128);
  ctx.beginPath();
  ctx.moveTo(10, 46);
  ctx.lineTo(149, 46);
  ctx.lineTo(149, 9);
  ctx.lineTo(246, 64);
  ctx.lineTo(149, 119);
  ctx.lineTo(149, 82);
  ctx.lineTo(10, 82);
  ctx.closePath();
  ctx.lineJoin = "round";
  ctx.strokeStyle = panel;
  ctx.lineWidth = 15;
  ctx.stroke();
  ctx.fillStyle = XR_HAND_COLOURS[left ? "left" : "right"];
  ctx.fill();
}

export function paintGuide(ctx: Canvas, step: OnboardingFrame["step"]) {
  ctx.clearRect(0, 0, 512, 512);
  ctx.beginPath();
  if (step === "smile" || step === "subtract") {
    ctx.moveTo(98, 303);
    ctx.quadraticCurveTo(256, 490, 414, 303);
    ctx.setLineDash([20, 31]);
  } else {
    ctx.setLineDash([]);
    ctx.arc(step === "eye1" ? 135 : 377, 167, 35, 0, 2 * Math.PI);
  }
  ctx.lineCap = "round";
  ctx.strokeStyle = panel;
  ctx.lineWidth = 20;
  ctx.stroke();
  ctx.strokeStyle = accent;
  ctx.lineWidth = 11;
  ctx.stroke();
}
