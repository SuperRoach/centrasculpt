import type { EditingMode } from "./agent-approval";

// These are Connector setup labels, not identities. A new project and chat
// still require an explicit Connect in the desktop app on every pairing.
const assistants = ["Codex", "Claude Desktop", "Other MCP"];
type Mode = Exclude<EditingMode, "read-only">;
type StoragePort = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const key = (assistant: string) => `pliant.website.editing.v1.${assistant}`;

export function websiteEditingPreferences(storage?: StoragePort) {
  const suppressed = new Set<string>();
  const read = (assistant: string): Mode | undefined => {
    if (!assistants.includes(assistant) || suppressed.has(assistant)) return;
    try {
      const mode = storage?.getItem(key(assistant));
      if (mode === "direct" || mode === "review") return mode;
    } catch {
      // Blocked browser storage always leaves the connection read-only.
    }
  };
  const save = (assistant: string, mode?: Mode) => {
    if (!storage || !assistants.includes(assistant)) return false;
    try {
      if (mode) storage.setItem(key(assistant), mode);
      else storage.removeItem(key(assistant));
      suppressed.delete(assistant);
      return true;
    } catch {
      suppressed.add(assistant);
      return false;
    }
  };
  // Never pick up a new or more permissive choice from another tab while
  // the matching number is on screen. An opt-out takes effect immediately.
  const snapshot = () => {
    const choices = new Map<string, Mode>();
    for (const assistant of assistants) {
      const mode = read(assistant);
      if (mode) choices.set(assistant, mode);
    }
    return choices;
  };
  const restore = (choices: Map<string, Mode>, assistant: string) => {
    const mode = choices.get(assistant);
    return mode && read(assistant) === mode ? mode : undefined;
  };
  return { read, save, snapshot, restore };
}

export function websiteEditingControls() {
  let storage: StoragePort | undefined;
  try {
    storage = window.localStorage;
  } catch {
    // Manual editing still works when the browser blocks storage.
  }
  const preferences = websiteEditingPreferences(storage);
  const element = document.createElement("div");
  const error = document.createElement("small");
  error.setAttribute("role", "alert");
  const choices = document.createElement("div");
  element.append(choices, error);
  const save = (assistant: string, mode?: Mode) => {
    const saved = preferences.save(assistant, mode);
    error.textContent = saved
      ? ""
      : mode
        ? "This browser couldn’t remember your editing choice."
        : "This browser couldn’t forget your choice. Check site storage before reconnecting.";
    return saved;
  };
  const option = (assistant: string, mode: Mode, pending?: Map<string, Mode>) => {
    const label = document.createElement("label");
    label.className = "agent-access-remember agent-website-editing";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = preferences.read(assistant) === mode;
    const text = document.createElement("span");
    text.textContent = `Remember editing for ${assistant}`;
    input.setAttribute("aria-label", text.textContent);
    const detail = document.createElement("small");
    detail.id = `agent-remember-${assistants.indexOf(assistant)}`;
    detail.textContent =
      (mode === "review" ? "Review each change" : "Allow direct edits") +
      " on every project you connect in this browser.";
    input.setAttribute("aria-describedby", detail.id);
    input.onchange = () => {
      if (!input.checked) pending?.delete(assistant);
      if (!save(assistant, input.checked ? mode : undefined)) input.checked = false;
      else if (pending && input.checked) pending.set(assistant, mode);
    };
    text.append(detail);
    label.append(input, text);
    choices.append(label);
  };
  const beforePairing = () => {
    choices.replaceChildren();
    const pending = preferences.snapshot();
    for (const [assistant, mode] of pending) option(assistant, mode, pending);
    return pending;
  };
  const connected = (assistant: string, mode: EditingMode) => {
    choices.replaceChildren();
    if (mode !== "read-only" && assistants.includes(assistant)) option(assistant, mode);
  };
  // Clear the old mode immediately when editing is turned off or changed.
  // A failed or interrupted switch to review must never leave direct saved.
  const changing = (assistant: string, previous: EditingMode) => {
    choices.replaceChildren();
    return previous !== "read-only" && preferences.read(assistant) === previous && save(assistant);
  };
  return { element, beforePairing, connected, changing, save, restore: preferences.restore };
}
