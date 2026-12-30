import type { MenuButton, MenuContent, MenuRect } from "./xr-menu-model";
import { buildSections, worldSections, type XRWorldMenu } from "./xr-world-menu";

// Only section roots can be destinations. A saved value is never a command to dispatch.
const world = worldSections.map(
  ([key, label, hint]) =>
    ({
      id: `world:${key}`,
      kind: "world",
      key,
      label,
      hint,
    }) as const,
);
const build = buildSections.map(
  ([key, label, , hint]) =>
    ({
      id: `build:${key}`,
      kind: "build",
      key,
      label,
      hint,
    }) as const,
);
const layers = {
  id: "layers",
  kind: "layers",
  label: "Layer options",
  hint: "Always open options for the selected layer or group",
} as const;
const destinations = [layers, ...world, ...build];
type Destination = (typeof destinations)[number];
const pinIcon = { glyph: "pin", colour: "#b2e5ce" } as const;

export class XRFavourites {
  private saved: string | null = null;
  constructor(
    private readonly menu: XRWorldMenu,
    private readonly storageKey = "pliant.xr.favourite",
  ) {
    try {
      this.saved = localStorage.getItem(storageKey);
    } catch {
      // The menu model survives closing the wheel and changing projects.
    }
  }
  get pinned(): Destination | undefined {
    return destinations.find((d) => d.id === this.saved);
  }
  private unavailable(d: Destination | undefined): string | undefined {
    if (!d) return this.saved ? "Section no longer available" : undefined;
    if (d.kind === "build") return this.menu.buildUnavailable(d.key);
  }
  save(id: string | null): void {
    if (id !== null && !destinations.some((d) => d.id === id)) return;
    this.saved = id;
    try {
      if (id === null) localStorage.removeItem(this.storageKey);
      else localStorage.setItem(this.storageKey, id);
    } catch {
      // Private browsing and quota errors leave this page's choice intact.
    }
  }
  wheelButton(rect: MenuRect, busy: boolean): MenuButton {
    const pin = this.pinned,
      reason = this.unavailable(pin);
    return {
      ...pinIcon,
      id: pin && !reason ? "favourite:open" : "favourite:edit",
      pinTarget: pin?.id,
      label: pin?.label ?? (reason ? "Change pin" : "Pin section"),
      detail: pin ? "Pinned to wheel" : "Choose a favourite",
      hint: reason ? `${reason} · Change favourite` : pin?.kind === "layers" ? pin.hint : undefined,
      muted: !!reason,
      disabled: busy,
      rect,
    };
  }
  picker(busy: boolean): MenuContent {
    const pin = this.pinned,
      reason = this.unavailable(pin);
    const buttons: MenuButton[] = [
      { id: "tools", label: "‹ Tools", rect: { x: 40, y: 140, width: 206, height: 78 } },
    ];
    if (this.saved)
      buttons.push({
        id: "favourite:remove",
        label: "Remove pin",
        disabled: busy,
        hint: "Clear the shortcut on the wheel",
        rect: { x: 772, y: 140, width: 340, height: 78 },
      });
    const choice = (d: Destination, x: number, y: number, height = 82) => {
      const blocked = this.unavailable(d);
      buttons.push({
        id: `favourite:pick:${d.id}`,
        label: d.label,
        detail: d.kind === "layers" ? "Follows your selection" : undefined,
        hint: d.hint,
        disabled: busy || !!blocked,
        disabledReason: blocked,
        selected: pin === d,
        rect: { x, y, width: 524, height },
      });
    };
    for (const [i, d] of world.entries()) choice(d, 40, 284 + i * 96);
    choice(layers, 40, 918, 120);
    for (const [i, d] of build.entries()) choice(d, 588, 284 + i * 96);
    return {
      title: this.saved ? "CHANGE FAVOURITE" : "PIN SECTION",
      subtitle:
        reason ?? (pin ? `Pinned · ${pin.label}` : "Choose one shortcut for the tool wheel"),
      labels: [
        { text: "World", x: 40, y: 236, small: true },
        { text: "Build", x: 588, y: 236, small: true },
        { text: "Layers", x: 40, y: 870, small: true },
      ],
      buttons,
      footer: pin
        ? "Choose another section to replace this pin"
        : "Your shortcut appears at the bottom right of the wheel",
    };
  }
  /** Add a pin control only at the root, leaving nested Back and Cancel actions intact. */
  panel(content: MenuContent, isLayer: boolean, fromPin: boolean, busy: boolean): void {
    const back = content.buttons.find((b) => b.id === "build:back");
    const section = isLayer
      ? layers
      : back
        ? build.find((d) => d.key === this.menu.buildDestination)
        : world.find((d) => d.key === this.menu.section);
    if (!section) return;
    if (fromPin && back) {
      back.id = "tools";
      back.label = "‹ Tools";
    }
    if (fromPin && isLayer) {
      const list = content.buttons.find((b) => b.id === "hier:list");
      if (list?.rect) list.rect = { ...list.rect, x: 224, width: 296 };
      content.buttons.unshift({
        id: "tools",
        label: "‹ Tools",
        rect: { x: 40, y: 140, width: 172, height: 74 },
      });
    }
    // The inspection pager owns the right side of the navigation row.
    const pager = this.menu.section === "visual" && !!back;
    if (pager && back.rect) back.rect = { ...back.rect, width: 180 };
    const pinned = this.pinned === section;
    content.buttons.push({
      ...pinIcon,
      id: pinned ? "favourite:edit" : "favourite:pin",
      pinTarget: section.id,
      label: pinned ? "Change favourite" : "Pin to wheel",
      hint: pinned
        ? "Replace or remove your shortcut"
        : isLayer
          ? layers.hint
          : this.pinned
            ? `Replace ${this.pinned.label} with ${section.label}`
            : `Open ${section.label} directly from Tools`,
      selected: pinned,
      disabled: busy,
      rect: { x: pager ? 236 : 750, y: 140, width: 362, height: 76 },
    });
  }
}
