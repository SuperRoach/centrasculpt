import type { Ray } from "three";
import type { MenuContent } from "./xr-menu-model";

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
  const current = Math.min(page, pages - 1);
  const start = current * PAGE_SIZE;
  const buttons: MenuContent["buttons"] = [
    {
      id: "world:home",
      label: "‹ Close inspection",
      rect: { x: 40, y: 140, width: 490, height: 78 },
    },
  ];
  if (pages > 1) {
    buttons.push(
      {
        id: `visual-page:${current - 1}`,
        label: "Previous",
        disabled: current === 0,
        rect: { x: 588, y: 140, width: 252, height: 78 },
      },
      {
        id: `visual-page:${current + 1}`,
        label: `Next (${current + 1}/${pages})`,
        disabled: current === pages - 1,
        rect: { x: 860, y: 140, width: 252, height: 78 },
      },
    );
  }
  actions.slice(start, start + PAGE_SIZE).forEach((action, i) => {
    buttons.push({
      ...action,
      id: `visual-action:${action.id}`,
      disabled: busy || action.disabled,
      rect: { x: 40 + (i % 2) * 548, y: 394 + Math.floor(i / 2) * 130, width: 524, height: 116 },
    });
  });
  return {
    title: "VISUAL INSPECTION",
    subtitle: "Aim at the model and pull the Tool trigger",
    labels: [
      { text: status, x: 40, y: 232, height: 74 },
      { text: detail ?? "", x: 40, y: 308, height: 74, small: true },
    ],
    buttons,
    footer: "Hold Support stick to inspect · release to resume your tool",
  };
}
