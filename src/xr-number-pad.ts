import type { MenuContent } from "./xr-menu-model";

/** Each tool retains its own parsing, validation, cancellation and apply commands. */
export function xrNumberPad(
  tool: "precision" | "primitive" | "assembly" | "enclosure",
  title: string,
  subtitle: string,
  entry: string,
  feedback: string,
  busy: boolean,
): MenuContent {
  const signed = tool === "precision" || tool === "assembly";
  const valid = !!entry.trim() && Number.isFinite(Number(entry));
  const buttons: MenuContent["buttons"] = [
    {
      id: tool === "precision" ? "precision:cancel" : `${tool}:cancel-field`,
      label: "‹ Cancel entry",
      rect: { x: 40, y: 140, width: 490, height: 78 },
    },
  ];
  const digits = ["7", "8", "9", "4", "5", "6", "1", "2", "3", "0", "."];
  if (signed) digits.push("-");
  for (const [i, key] of digits.entries()) {
    buttons.push({
      id: `${tool}:key:${key}`,
      label: key,
      rect: { x: 40 + (i % 3) * 250, y: 366 + Math.floor(i / 3) * 160, width: 230, height: 140 },
      disabled: busy,
    });
  }
  buttons.push(
    {
      id: tool === "precision" ? "precision:backspace" : `${tool}:key:back`,
      label: "Delete digit",
      hint: "Remove the last character",
      disabled: busy || !entry,
      disabledReason: entry ? undefined : "No digits to delete",
      rect: { x: 790, y: 366, width: 322, height: 140 },
    },
    {
      id: tool === "assembly" ? "assembly:key:apply" : `${tool}:apply`,
      label: "Apply",
      disabled: busy || !valid,
      disabledReason: valid ? undefined : "Enter a number first",
      rect: { x: 790, y: 846, width: 322, height: 140 },
    },
  );
  return {
    title,
    subtitle,
    buttons,
    labels: [{ text: `${entry}│`, x: 40, y: 266, width: 1072, height: 80, value: true }],
    footer: busy ? "Finish the current edit first" : feedback || "Apply to keep this value",
  };
}
