import { radialGap } from "./array-spacing";
import type { ModellingCommand } from "./modelling-api";
import type { ArrayDefinition } from "./object-array";
import type { PrimitiveSource } from "./parametric-primitive";
import {
  PRIMITIVE_CHOICES,
  primitiveFieldLabel,
  primitiveFields,
  primitiveLabel,
  primitiveWorldDimensions,
} from "./parametric-primitive";
import { fromDisplay, toDisplay } from "./physical-units";
import type { PrecisionField, PrecisionTools } from "./precision-tools";
import type { PrimitiveTools } from "./primitive-tools";
import { uniformScale } from "./transform";
/** Contextual creation/editing controls; refresh never replaces an input being typed. */
export function primitiveUI(
  tools: PrimitiveTools,
  host: HTMLElement,
  busy: () => boolean,
  precision: PrecisionTools,
  runArrayCommand?: (command: ModellingCommand) => Promise<void>,
  preview?: {
    state: (open: boolean, editing: boolean) => void;
    source: () => PrimitiveSource | undefined;
  },
) {
  if (!tools.source) tools.editing = false;
  const panel = document.createElement("details");
  panel.className = "primitive-panel";
  const title = document.createElement("summary");
  title.textContent = "Primitives";
  panel.append(title);
  panel.ontoggle = () => {
    preview?.state(panel.open, tools.editing);
    sync();
  };
  const body = document.createElement("div");
  body.className = "primitive-body";
  panel.append(body);
  const status = document.createElement("p");
  status.className = "primitive-status";
  status.setAttribute("role", "status");
  const buttons: HTMLButtonElement[] = [];
  const button = (
    parent: HTMLElement,
    label: string,
    action: () => void | Promise<void>,
    className = "",
  ) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.className = className;
    b.onclick = () => {
      if (busy() || tools.pending) return;
      void Promise.resolve()
        .then(() => {
          const work = action();
          sync();
          return work;
        })
        .then(sync)
        .catch((e) => {
          status.hidden = false;
          status.textContent = e instanceof Error ? e.message : String(e);
        });
    };
    parent.append(b);
    buttons.push(b);
    return b;
  };
  const modes = document.createElement("div");
  modes.className = "primitive-modes";
  modes.setAttribute("role", "group");
  modes.setAttribute("aria-label", "Primitive workflow");
  body.append(modes);
  const newMode = button(modes, "Create new", () => {
    tools.editing = false;
  });
  const editMode = button(modes, "Edit selected", () => {
    tools.editing = true;
  });
  const shapes = document.createElement("div");
  shapes.className = "primitive-shapes";
  shapes.setAttribute("role", "group");
  shapes.setAttribute("aria-label", "New primitive type");
  body.append(shapes);
  const icons: Record<string, string> = {
    cone: '<path d="M16 3 4 25q12 8 24 0Z"/>',
    capsule: '<rect x="8" y="2" width="16" height="28" rx="8"/>',
    torus: '<ellipse cx="16" cy="16" rx="14" ry="10"/><ellipse cx="16" cy="16" rx="6" ry="4"/>',
    "tapered-box": '<path d="m16 3 8 4v2l6 15-14 6-14-6L8 9V7Zm-8 4 8 4 8-4M16 11v19"/>',
    pyramid: '<path d="m16 2-14 23 14 5 14-5ZM16 2v28M2 25l14-6 14 6"/>',
    box: '<path d="m16 3 12 7v13l-12 7-12-7V10Zm-12 7 12 7 12-7M16 17v13"/>',
    cylinder:
      '<ellipse cx="16" cy="7" rx="11" ry="4"/><path d="M5 7v18c0 5 22 5 22 0V7M5 25c0-5 22-5 22 0"/>',
    sphere:
      '<circle cx="16" cy="16" r="13"/><ellipse cx="16" cy="16" rx="6" ry="13"/><path d="M3 16c5 5 21 5 26 0"/>',
    text: '<path d="M3 7V3h26v4M16 3v26M9 29h14M7 12h18"/>',
  };
  const shapeButtons = new Map<string, HTMLButtonElement>();
  for (const kind of PRIMITIVE_CHOICES) {
    const b = button(
      shapes,
      kind === "tapered-box" ? "Tapered box" : kind[0].toUpperCase() + kind.slice(1),
      () => tools.select(kind),
    );
    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    icon.setAttribute("viewBox", "0 0 32 32");
    icon.setAttribute("aria-hidden", "true");
    icon.innerHTML = icons[kind];
    b.prepend(icon);
    shapeButtons.set(kind, b);
  }
  const heading = document.createElement("div");
  heading.className = "primitive-heading";
  const name = document.createElement("strong");
  const units = button(
    heading,
    "mm",
    () => {
      precision.activate("precision:unit");
    },
    "primitive-units",
  );
  units.title = "Change physical units: millimetres, centimetres or inches";
  heading.prepend(name);
  body.append(heading);
  const dimensions = document.createElement("fieldset");
  dimensions.className = "numeric-transform primitive-dimensions";
  body.append(dimensions);
  const result = document.createElement("p");
  result.className = "primitive-bounds";
  body.append(result);
  const create = button(body, "Create Box", () => tools.create(), "primitive-primary");
  create.title = "Move or rotate the draft, size it with Scale, then create the editable source";
  const empty = document.createElement("p");
  empty.className = "primitive-note";
  empty.textContent = "Select a primitive in Layers to edit its dimensions.";
  body.append(empty);
  const transformPanel = document.createElement("details");
  transformPanel.className = "primitive-transform";
  const transformTitle = document.createElement("summary");
  transformTitle.textContent = "Position, rotation & scale";
  transformPanel.append(transformTitle);
  body.append(transformPanel);
  const transformInputs = new Map<PrecisionField, HTMLInputElement>();
  for (const [label, fields] of [
    ["Position", ["px", "py", "pz"]],
    ["Rotation · degrees", ["rx", "ry", "rz"]],
    ["Uniform scale", ["scale"]],
  ] as [string, PrecisionField[]][]) {
    const group = document.createElement("fieldset");
    group.className = "numeric-transform";
    const legend = document.createElement("legend");
    legend.textContent = label;
    group.append(legend);
    transformPanel.append(group);
    for (const field of fields) {
      const row = document.createElement("label"),
        input = document.createElement("input");
      const text = field === "scale" ? "Scale" : "XYZ"["xyz".indexOf(field[1])];
      row.textContent = text;
      input.type = "number";
      input.step = "any";
      input.setAttribute("aria-label", `Primitive ${label} ${text}`);
      input.onchange = () => {
        try {
          if (!input.value.trim()) throw new Error("Enter a value.");
          precision.apply(field, Number(input.value));
          sync();
        } catch (e) {
          status.hidden = false;
          status.textContent = String(e);
        }
      };
      input.onkeydown = (e) => {
        if (e.key === "Enter") input.blur();
        if (e.key === "Escape") {
          input.value = precision.value(field);
          input.blur();
        }
      };
      row.append(input);
      group.append(row);
      transformInputs.set(field, input);
    }
  }
  const sourceActions = document.createElement("div");
  sourceActions.className = "primitive-source-actions";
  body.append(sourceActions);
  const restore = button(
    sourceActions,
    "Restore initial dimensions",
    () => tools.restoreOriginal(),
    "primitive-restore",
  );
  restore.title = "Restore the dimensions saved when this primitive was created; supports Undo";
  const bake = button(sourceActions, "Bake to Sculpt Layer", () => tools.bake(), "primitive-bake");
  bake.title = "Create editable sculpt geometry and keep the parametric source; supports Undo";
  const note = document.createElement("p");
  note.className = "primitive-note";
  sourceActions.append(note);
  note.textContent =
    "Bake when you’re ready to sculpt, cut or paint. Your editable source is kept.";
  body.append(status);
  const repeat = document.createElement("details");
  repeat.className = "primitive-transform array-panel";
  const repeatTitle = document.createElement("summary");
  repeatTitle.textContent = "Array / Repeat";
  repeat.append(repeatTitle);
  const repeatForm = document.createElement("div");
  repeatForm.className = "numeric-transform";
  repeat.append(repeatForm);
  const kind = document.createElement("select");
  kind.setAttribute("aria-label", "Array type");
  for (const [value, label] of [
    ["linear", "Linear"],
    ["radial", "Radial"],
  ]) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    kind.append(option);
  }
  repeatForm.append(kind);
  const fields = new Map<string, HTMLInputElement>();
  const field = (key: string, label: string, value: string, step = "any") => {
    const row = document.createElement("label"),
      input = document.createElement("input");
    row.textContent = label;
    input.type = "number";
    input.step = step;
    input.value = value;
    input.setAttribute("aria-label", label);
    row.append(input);
    repeatForm.append(row);
    fields.set(key, input);
    return input;
  };
  field("count", "Count", "4", "1");
  field("scale", "Scale per item (%)", "100");
  field("spacing", "Spacing (mm)", "10");
  const gapInput = field("gap", "Gap between copies (mm)", "10");
  let gapEdited = false;
  gapInput.oninput = () => {
    gapEdited = true;
  };
  gapInput.title =
    "Gap between projected source bounds. Adjusts the circle centre and keeps the original object fixed.";
  field("angle", "Total angle (degrees)", "360");
  field("offset", "Angular offset (degrees)", "0");
  const axis = document.createElement("select");
  axis.setAttribute("aria-label", "Array axis");
  for (const value of ["x", "y", "z"]) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = `Axis ${value.toUpperCase()}`;
    axis.append(option);
  }
  repeatForm.append(axis);
  for (const [i, value] of ["0", "0", "0"].entries())
    field(`pivot${i}`, `Pivot ${"XYZ"[i]} (mm)`, value);
  const centered = document.createElement("input");
  centered.type = "checkbox";
  centered.setAttribute("aria-label", "Centre linear distribution");
  const centeredLabel = document.createElement("label");
  centeredLabel.append(centered, " Centre linear distribution");
  repeatForm.append(centeredLabel);
  const orientation = document.createElement("select");
  orientation.setAttribute("aria-label", "Radial orientation");
  for (const [value, label] of [
    ["rotate", "Rotate with array"],
    ["retain", "Keep object orientation"],
  ]) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    orientation.append(option);
  }
  repeatForm.append(orientation);
  const syncArrayKind = () => {
    const radial = kind.value === "radial";
    for (const key of ["angle", "offset", "pivot0", "pivot1", "pivot2", "gap"])
      fields.get(key)!.parentElement!.hidden = !radial;
    fields.get("spacing")!.parentElement!.hidden = radial;
    centeredLabel.hidden = radial;
    orientation.hidden = !radial;
  };
  kind.onchange = syncArrayKind;
  const repeatButtons = document.createElement("div");
  repeatButtons.className = "primitive-source-actions array-actions";
  repeat.append(repeatButtons);
  const repeatAction = (label: string, action: () => Promise<void>) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.onclick = () =>
      void action()
        .then(sync)
        .catch((e) => {
          status.hidden = false;
          status.textContent = e instanceof Error ? e.message : String(e);
        });
    repeatButtons.append(b);
    return b;
  };
  const applyArray = repeatAction("Create array", async () => {
    if (!runArrayCommand) throw new Error("Array commands are unavailable.");
    const layer = tools.layers().active.layer,
      count = Number(fields.get("count")!.value),
      axisName = axis.value,
      axisVector: [number, number, number] =
        axisName === "x" ? [1, 0, 0] : axisName === "y" ? [0, 1, 0] : [0, 0, 1],
      existing = layer.array;
    let definition: ArrayDefinition;
    if (kind.value === "linear")
      definition = {
        id: existing?.id ?? "pending",
        kind: "linear",
        enabled: true,
        count,
        scalePerItem: Number(fields.get("scale")!.value) / 100,
        spacingModelUnits: Number(fields.get("spacing")!.value),
        axis: axisVector,
        centered: centered.checked,
      };
    else
      definition = {
        id: existing?.id ?? "pending",
        kind: "radial",
        enabled: true,
        count,
        scalePerItem: Number(fields.get("scale")!.value) / 100,
        totalAngleRadians: (Number(fields.get("angle")!.value) * Math.PI) / 180,
        pivot: [
          Number(fields.get("pivot0")!.value),
          Number(fields.get("pivot1")!.value),
          Number(fields.get("pivot2")!.value),
        ],
        axis: axisVector,
        angularOffsetRadians: (Number(fields.get("offset")!.value) * Math.PI) / 180,
        orientation: orientation.value as "rotate" | "retain",
      };
    if (definition.kind === "radial" && (gapEdited || !existing) && count > 1) {
      const mm = tools.settings.millimetresPerUnit,
        inheritedScale =
          uniformScale(tools.layers().project.layerStack.hierarchy.world(layer.id)) /
          uniformScale(layer.transform),
        local = {
          ...definition,
          pivot: definition.pivot.map((v) => v / mm) as [number, number, number],
        };
      definition.pivot = radialGap(
        local,
        layer.transform,
        layer.volume.bounds,
        layer.primitive,
        Number(gapInput.value) / mm / inheritedScale,
      ).pivot.map((v) => v * mm) as [number, number, number];
    }
    if (existing) await runArrayCommand({ type: "array.update", id: layer.id, definition });
    else {
      const { id: _id, ...newDefinition } = definition;
      await runArrayCommand({ type: "array.create", id: layer.id, definition: newDefinition });
    }
  });
  const toggleArray = repeatAction("Array enabled", async () => {
    if (!runArrayCommand) throw new Error("Array commands are unavailable.");
    const layer = tools.layers().active.layer,
      a = layer.array;
    if (!a) throw new Error("Create an array first.");
    const definition = structuredClone(a);
    definition.enabled = !a.enabled;
    if (definition.kind === "linear")
      definition.spacingModelUnits *= tools.settings.millimetresPerUnit;
    else
      definition.pivot = definition.pivot.map((v) => v * tools.settings.millimetresPerUnit) as [
        number,
        number,
        number,
      ];
    await runArrayCommand({ type: "array.update", id: layer.id, definition });
  });
  const removeArray = repeatAction("×", async () => {
    const layer = tools.layers().active.layer;
    if (!runArrayCommand) throw new Error("Array commands are unavailable.");
    await runArrayCommand({ type: "array.remove", id: layer.id });
  });
  removeArray.className = "array-remove";
  removeArray.title = "Remove array";
  removeArray.setAttribute("aria-label", "Remove array");
  toggleArray.className = "array-toggle";
  const bakeArray = repeatAction("Bake to Independent Sculpt", async () => {
    const layer = tools.layers().active.layer;
    if (!runArrayCommand) throw new Error("Array commands are unavailable.");
    await runArrayCommand({ type: "array.bake", id: layer.id });
  });
  body.append(repeat);
  host.append(panel);
  let key = "",
    arrayKey = "",
    project = tools.layers().project,
    selectedLayerId = tools.layers().project.activeLayerId;
  const sync = () => {
    if (project !== tools.layers().project) {
      project = tools.layers().project;
      panel.open = false;
      selectedLayerId = "";
    }
    const editor = tools.layers();
    if (editor.project.activeLayerId !== selectedLayerId) {
      selectedLayerId = editor.project.activeLayerId;
      if (!editor.selectedGroupId && editor.active.layer.primitive?.kind === "text") {
        tools.editing = true;
        panel.open = true;
      }
    }
    if (panel.open && tools.editing && !tools.source) tools.editing = false;
    const selected = tools.source,
      editing = tools.editing,
      source = (selected && preview?.source()) ?? selected ?? tools.draft,
      blocked = busy() || tools.pending;
    preview?.state(panel.open, editing);
    for (const b of buttons) b.disabled = blocked;
    editMode.disabled =
      blocked || !tools.layers().active.layer.primitive || !!tools.layers().selectedGroupId;
    editMode.title = "Select a primitive in Layers to edit its dimensions";
    newMode.setAttribute("aria-pressed", String(!editing));
    editMode.setAttribute("aria-pressed", String(editing));
    shapes.hidden = editing;
    dimensions.hidden = editing && !selected;
    heading.hidden = editing && !selected;
    empty.hidden = !editing || !!selected;
    create.hidden = editing;
    sourceActions.hidden = !selected;
    repeat.hidden = !tools.layers().active.layer || !!tools.layers().selectedGroupId;
    const activeArray = tools.layers().active.layer.array;
    const layer = tools.layers().active.layer,
      nextArrayKey = JSON.stringify([
        tools.layers().project.id,
        layer.id,
        activeArray,
        layer.transform,
        layer.primitive,
        tools.settings.millimetresPerUnit,
      ]);
    if (nextArrayKey !== arrayKey) {
      arrayKey = nextArrayKey;
      gapEdited = false;
      if (activeArray) {
        kind.value = activeArray.kind;
        fields.get("count")!.value = String(activeArray.count);
        fields.get("scale")!.value = String((activeArray.scalePerItem ?? 1) * 100);
        fields.get("spacing")!.value =
          activeArray.kind === "linear"
            ? String(activeArray.spacingModelUnits * tools.settings.millimetresPerUnit)
            : "10";
        fields.get("angle")!.value =
          activeArray.kind === "radial"
            ? String((activeArray.totalAngleRadians * 180) / Math.PI)
            : "360";
        fields.get("offset")!.value =
          activeArray.kind === "radial"
            ? String((activeArray.angularOffsetRadians * 180) / Math.PI)
            : "0";
        axis.value = activeArray.axis[0] !== 0 ? "x" : activeArray.axis[1] !== 0 ? "y" : "z";
        if (activeArray.kind === "radial")
          activeArray.pivot.forEach((v, i) => {
            fields.get(`pivot${i}`)!.value = String(v * tools.settings.millimetresPerUnit);
          });
        centered.checked = activeArray.kind === "linear" && activeArray.centered;
        orientation.value = activeArray.kind === "radial" ? activeArray.orientation : "rotate";
        if (activeArray.kind === "radial") {
          const inheritedScale =
            uniformScale(tools.layers().project.layerStack.hierarchy.world(layer.id)) /
            uniformScale(layer.transform);
          gapInput.value = String(
            Number(
              Math.max(
                0,
                radialGap(activeArray, layer.transform, layer.volume.bounds, layer.primitive).gap *
                  tools.settings.millimetresPerUnit *
                  inheritedScale,
              ).toFixed(6),
            ),
          );
        }
      }
      syncArrayKind();
    }
    applyArray.textContent = activeArray ? "Update array" : "Create array";
    for (const control of [
      kind,
      axis,
      centered,
      orientation,
      ...fields.values(),
      applyArray,
      toggleArray,
      removeArray,
      bakeArray,
    ])
      control.disabled = blocked || !tools.layers().active.layer.editable;
    if (kind.value === "radial" && Number(fields.get("count")!.value) < 2) gapInput.disabled = true;
    toggleArray.hidden = !activeArray;
    toggleArray.textContent = activeArray?.enabled ? "Array enabled" : "Array disabled";
    toggleArray.setAttribute("aria-pressed", String(!!activeArray?.enabled));
    toggleArray.title = activeArray?.enabled ? "Disable array" : "Enable array";
    removeArray.hidden = !activeArray;
    bakeArray.hidden = !activeArray;
    transformPanel.hidden = !selected;
    units.textContent = tools.settings.unit;
    name.textContent = selected
      ? `${source.kind === "text" ? `Text · ` : ""}${tools.layers().active.layer.name}`
      : `New ${primitiveLabel(tools.draft)}`;
    for (const [kind, b] of shapeButtons)
      b.setAttribute(
        "aria-pressed",
        String(
          kind === "cone"
            ? tools.draft.kind === "cylinder" && tools.draft.topDiameter === 0
            : tools.draft.kind === kind &&
                !(
                  kind === "cylinder" &&
                  tools.draft.kind === "cylinder" &&
                  tools.draft.topDiameter === 0
                ),
        ),
      );
    create.textContent = `Create ${primitiveLabel(tools.draft)}`;
    result.hidden = editing && !selected;
    result.textContent = selected
      ? `${source.kind === "text" ? `“${source.text}” · ` : ""}${primitiveWorldDimensions(
          source,
          tools.layers().active.layer.transform,
        )
          .map((v) => toDisplay(v, tools.settings).toFixed(2))
          .join(" × ")} ${tools.settings.unit} · physical bounds`
      : `${source.kind === "text" ? "Bundled Helvetiker outlines · XY face · Z extrusion" : source.kind === "torus" ? "Ring centreline radius · tube diameter · XZ ring, Y axis" : source.kind === "capsule" ? "Overall Y height ≥ diameter · hemispherical ends" : source.kind === "tapered-box" ? "Independent X widths and Z depths · bottom −Y, top +Y" : source.kind === "pyramid" ? "X width · Z depth · base −Y, apex +Y" : source.kind === "box" ? "X width · Y height · Z depth" : source.kind === "cylinder" ? "X/Z diameter · Y height" : "X width · Y height · Z depth"} · drag handles to size, then Create`;
    result.title = selected
      ? "Model-axis bounds include rotation, scale and parent transforms. Dimension fields edit local source parameters."
      : "Use Move or Rotate to position the draft, Scale to size it, then Create.";
    const editable = !!selected && tools.layers().active.layer.editable;
    bake.disabled = restore.disabled = blocked || !editable;
    for (const [field, input] of transformInputs) {
      if (document.activeElement !== input) input.value = precision.value(field);
      input.disabled = blocked || !editable;
    }
    status.textContent = tools.pending
      ? "Updating primitive…"
      : tools.feedback.startsWith("Choose a type") || tools.feedback.startsWith("Applied")
        ? ""
        : tools.feedback;
    status.hidden = !status.textContent;
    // Updating fields inside a closed disclosure can leave Chromium's fieldset
    // without a layout box. The toggle handler syncs the current draft on open.
    if (!panel.open) return;
    const next = JSON.stringify([
      source,
      selected ? tools.layers().active.layer.id : null,
      editing,
      tools.settings.unit,
      tools.settings.millimetresPerUnit,
      blocked,
      editable,
      activeArray,
    ]);
    for (const input of dimensions.querySelectorAll("input"))
      input.disabled = blocked || (!!selected && !editable);
    if (next === key || dimensions.contains(document.activeElement)) return;
    key = next;
    dimensions.replaceChildren();
    const legend = document.createElement("legend");
    legend.textContent = "Dimensions";
    dimensions.append(legend);
    if (source.kind === "text") {
      const textRow = document.createElement("div"),
        textLabel = document.createElement("label"),
        textInput = document.createElement("input");
      textRow.className = "primitive-text-row";
      textLabel.textContent = "Text";
      textInput.type = "text";
      textInput.maxLength = 20;
      textInput.setAttribute("aria-label", "Text");
      textInput.value = source.text;
      textInput.disabled = blocked || (!!selected && !editable);
      textInput.onchange = () => {
        const work = tools.editText({ text: textInput.value }, !!selected);
        sync();
        void work.then(sync).catch((e) => {
          status.hidden = false;
          status.textContent = String(e);
        });
      };
      const alignRow = document.createElement("label"),
        align = document.createElement("select");
      textLabel.append(textInput);
      alignRow.textContent = "Align";
      for (const value of ["left", "center", "right"] as const) {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = value[0].toUpperCase() + value.slice(1);
        align.append(option);
      }
      align.value = source.alignment;
      align.disabled = blocked || (!!selected && !editable);
      align.onchange = () => {
        const work = tools.editText(
          { alignment: align.value as "left" | "center" | "right" },
          !!selected,
        );
        sync();
        void work.then(sync).catch((e) => {
          status.hidden = false;
          status.textContent = String(e);
        });
      };
      align.setAttribute("aria-label", "Align");
      alignRow.append(align);
      textRow.append(textLabel, alignRow);
      dimensions.append(textRow);
    }
    let textMetrics: HTMLDivElement | undefined;
    for (const [field, value] of Object.entries(primitiveFields(source))) {
      if (field === "kind") continue;
      const row = document.createElement("label"),
        input = document.createElement("input");
      row.textContent = primitiveFieldLabel(field, source);
      if (source.kind === "text" && field === "depth") row.className = "primitive-text-depth";
      if (field === "majorRadius")
        row.title = "Radius from the torus centre to the tube centreline";
      input.type = field === "tyre" ? "range" : "number";
      if (field === "tyre") {
        input.max = "100";
        row.className = "primitive-tyre-control";
        row.textContent = "Tyre shape";
        const output = document.createElement("output");
        output.textContent = String(Math.round(Number(value)));
        row.append(output);
        input.title = "0 = Torus · 100 = Tyre";
      }
      input.min = "0";
      input.step = field === "tyre" ? "1" : "any";
      input.value = (
        field === "tyre" ? Math.round(Number(value)) : toDisplay(Number(value), tools.settings)
      ).toString();
      input.setAttribute(
        "aria-label",
        `${field} (${field === "tyre" ? "%" : tools.settings.unit})`,
      );
      input.disabled = blocked || (!!selected && !editable);
      input.onchange = () => {
        if (!input.value.trim()) {
          status.hidden = false;
          status.textContent = "Enter a dimension.";
          return;
        }
        if (field === "topDiameter" && Number(input.value) < 0) input.value = "0";
        const work =
          source.kind === "text"
            ? tools.editText(
                { [field]: fromDisplay(Number(input.value), tools.settings) },
                !!selected,
              )
            : tools.dimension(field, Number(input.value), !!selected);
        sync();
        void work.then(sync).catch((e) => {
          status.hidden = false;
          status.textContent = String(e);
        });
      };
      if (!selected)
        input.oninput = () => {
          const dimension = Number(input.value);
          if (!input.value.trim() || !Number.isFinite(dimension) || dimension <= 0) return;
          void (
            source.kind === "text"
              ? tools.editText({ [field]: fromDisplay(dimension, tools.settings) }, false)
              : tools.dimension(field, dimension, false)
          )
            .then(sync)
            .catch(() => {});
        };
      if (field === "tyre")
        input.addEventListener("input", () => {
          input.value = String(Math.round(Number(input.value)));
          const output = row.querySelector("output");
          if (output) output.textContent = input.value;
        });
      input.onkeydown = (e) => {
        if (e.key === "Enter") input.blur();
        if (e.key === "Escape") {
          input.value = (
            field === "tyre" ? Math.round(Number(value)) : toDisplay(Number(value), tools.settings)
          ).toString();
          input.blur();
        }
      };
      row.append(input);
      if (field === "tyre") {
        const endpoints = document.createElement("span");
        endpoints.className = "primitive-tyre-endpoints";
        const start = document.createElement("span"),
          end = document.createElement("span");
        start.textContent = "0 = Torus";
        end.textContent = "100 = Tyre";
        endpoints.append(start, end);
        row.append(endpoints);
      }
      if (source.kind === "text" && (field === "letterHeight" || field === "letterSpacing")) {
        textMetrics ??= document.createElement("div");
        textMetrics.className = "primitive-text-metrics";
        textMetrics.append(row);
        if (field === "letterSpacing") dimensions.append(textMetrics);
      } else dimensions.append(row);
    }
  };
  sync();
  return {
    sync,
    openSelectedText() {
      if (busy() || tools.pending || tools.layers().active.layer.primitive?.kind !== "text") return;
      tools.editing = true;
      panel.open = true;
      sync();
      const field = dimensions.querySelector<HTMLInputElement>('input[type="text"]:enabled');
      (field ?? title).focus();
    },
  };
}
