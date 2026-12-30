import type { Ray } from "three";
import type { MenuContent } from "./xr-menu-model";
import { addVRPagination } from "./xr-ui-style";

/** Shared operations are owned by the editor. XR only presents them and passes world-space rays. */
export interface XRInspectionPort {
  readonly active: boolean;
  open(): void;
  close(): void;
  sync(): void;
  point(ray: Ray): void;
  controls(): {
    status: string;
    detail?: string;
    actions: readonly {
      id: string;
      label: string;
      detail?: string;
      disabled?: boolean;
      selected?: boolean;
    }[];
  };
  activate(id: string): void;
}

const PAGE_SIZE = 10;

export function inspectionContent(
  { status, detail, actions }: ReturnType<XRInspectionPort["controls"]>,
  page: number,
  busy: boolean,
): MenuContent {
  const pages = Math.max(1, Math.ceil(actions.length / PAGE_SIZE));
  const current = Math.max(0, Math.min(page, pages - 1));
  const start = current * PAGE_SIZE;
  const buttons: MenuContent["buttons"] = [
    {
      id: "build:back",
      label: "‹ Build",
      rect: { x: 40, y: 140, width: 490, height: 78 },
    },
  ];
  const labels: MenuContent["labels"] = [
    { text: status, x: 40, y: 232, height: 74 },
    { text: detail ?? "", x: 40, y: 308, height: 74, small: true },
  ];
  if (pages > 1)
    addVRPagination(
      buttons,
      labels,
      current,
      pages,
      `visual-page:${current - 1}`,
      `visual-page:${current + 1}`,
    );
  const running = actions.some((action) => action.id === "cancel");
  actions.slice(start, start + PAGE_SIZE).forEach((action, i) => {
    buttons.push({
      ...action,
      id: `visual-action:${action.id}`,
      disabled: busy || action.disabled,
      hint: action.detail,
      disabledReason: busy
        ? "Finish the current edit first."
        : !action.disabled
          ? undefined
          : running
            ? "Wait for inspection to finish or choose Cancel."
            : action.id === "scan"
              ? "Choose the objects needed for this check."
              : action.detail
                ? `${action.detail} · No other choices available`
                : "Unavailable for this selection",
      rect: { x: 40 + (i % 2) * 548, y: 394 + Math.floor(i / 2) * 130, width: 524, height: 116 },
    });
  });
  return {
    title: "VISUAL INSPECTION",
    subtitle: "Aim at the model and pull the Tool trigger",
    labels,
    buttons,
    footer: "Hold Support stick to inspect · release to resume your tool",
  };
}
