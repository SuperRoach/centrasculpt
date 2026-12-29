import { bindMark, markSvg } from "../../src/pliant-mark.js";
import { labels } from "../setup.mjs";
import "./index.css";

// Only the embedded window receives Wails bindings. The external editor has
// no access to this API, including permission grants or assistant setup.
const api = window.go.main.Connector;
const bridge = {
  read: () => api.Read(),
  observe: (refresh) => window.runtime.EventsOn("changed", refresh),
  copy: (field, label) => api.Copy(field, label),
  setupCodex: () => api.SetupCodex(),
  extension: () => api.Extension(),
  open: (editor) => api.Open(editor),
  approve: (assistant, editor, key, remember) =>
    api.Approve(assistant, editor, key ?? "", remember),
  forgetCodex: () => api.ForgetCodex(),
  reject: (id) => api.Reject(id),
  disconnect: (cancel) => api.Disconnect(cancel),
};
const element = (id) => document.getElementById(id);
const show = (id, visible) => {
  element(id).hidden = !visible;
};
const text = (id, value) => {
  if (element(id).textContent !== value) element(id).textContent = value;
};
const assistant = element("assistants");
const editor = element("editors");
const remember = element("remember-codex");
const brand = document.querySelector(".brand");
brand.insertAdjacentHTML("afterbegin", markSvg);
bindMark(brand.querySelector("svg"));
let setup = labels[0];
let latest;
let inFlight = false;
let choiceFor;
let rememberFor;
let manual = false;
let suggestionKey;

function guide(label) {
  setup = label;
  for (const button of document.querySelectorAll("nav button")) {
    button.setAttribute("aria-pressed", String(button.textContent === label));
  }
  for (const [index, id] of ["codex", "claude", "other"].entries())
    show(id, label === labels[index]);
  text("argument", label);
  show("codex-manual", label === "Codex");
  show("codex-approval", label === "Codex");
  show("json-settings", label === "Other MCP");
  text("copied", "");
  element("settings").open = label === "Other MCP";
}

// Keep the selected instance stable when requests expire or another client arrives.
function choices(select, options, empty) {
  const key = JSON.stringify(options);
  if (select.dataset.options === key) return;
  const previous = select.value;
  select.dataset.options = key;
  select.replaceChildren(new Option(options.length ? "Choose one" : empty, ""));
  for (const [id, label] of options) select.add(new Option(label, id));
  select.disabled = !options.length;
  if (options.some(([id]) => previous === id)) {
    if (options.length === 1 || select.dataset.picked === previous) select.value = previous;
  } else {
    delete select.dataset.picked;
    if (options.length === 1 && !previous) select.value = options[0][0];
  }
}

function render() {
  if (!latest) return;
  const { assistants, editors, active, switching, helper, version, requester } = latest;
  const locked = switching || inFlight;
  show("pair", editors.length > 0);
  const repeated = (client) =>
    assistants.some((other) => other.id !== client.id && other.label === client.label);
  const name = (client) => (repeated(client) ? client.connectionName : client.label);
  text("command", helper);
  text("version", "v" + version);
  document.body.toggleAttribute("data-active", !!active);
  choices(
    editor,
    editors.map((e) => [e.id, e.code + " · " + e.project]),
    "Waiting for Connect",
  );
  const request = editors.find((e) => e.id === editor.value);
  // A manual selection belongs to one project request. Never reuse it for
  // another tab or silently replace it if the selected chat closes.
  if (choiceFor !== request?.id) {
    choiceFor = request?.id;
    rememberFor = undefined;
    manual = false;
    delete assistant.dataset.picked;
    delete assistant.dataset.options;
    assistant.value = "";
  }
  if (request && assistant.value && !assistants.some((a) => a.id === assistant.value))
    manual = true;
  choices(
    assistant,
    assistants.map((a) => [a.id, a.connectionName]),
    "Waiting for an assistant",
  );
  const chat = assistants.find((a) => a.id === requester?.assistantId);
  const detected = !active && request && !manual && assistants.length > 1 && chat;
  if (manual && !assistant.dataset.picked) assistant.value = "";
  if (!manual && (assistants.length > 1 || requester?.ambiguous))
    assistant.value = detected ? detected.id : "";
  suggestionKey = detected ? requester.key : undefined;
  const client = assistants.find((a) => a.id === assistant.value);
  // Consent belongs to this exact choice, even if another chat has the same label.
  const canRemember = !active && request?.canRemember === true && client?.label === "Codex";
  if (!canRemember || rememberFor !== client.id) remember.checked = false;
  rememberFor = canRemember ? client.id : undefined;
  remember.disabled = !canRemember || locked;
  show("remember-option", canRemember);
  show("replace-browser", latest.rememberedCodex === true);
  show("remembered", latest.rememberedCodex === true);
  text(
    "pairing-help",
    active
      ? "Forgetting this pairing leaves the current session connected."
      : "Open one project on the website and ask Codex to “Connect to Pliant”.",
  );
  element("forget-codex").disabled = locked;
  show("detected", !!detected);
  if (detected) text("chat-name", `Detected ${detected.connectionName}`);
  show("assistant-choice", !detected && (assistants.length > 1 || !client));
  show("ids", !active && !detected && !client && assistants.length > 1);
  text(
    "ids",
    requester?.ambiguous
      ? "More than one chat asked to connect. Ask your chat for its Pliant connection name and choose it above."
      : !manual && assistants.some((a) => a.label === "Codex")
        ? "Ask your Codex chat to “Connect to Pliant” and it will be selected here. Or choose an assistant above."
        : assistants.some(repeated)
          ? "Ask your chat for its Pliant connection name and choose it above."
          : "Choose your assistant above.",
  );
  show("editor-choice", editors.length > 1 || !request);
  show("end", !!active);
  if (active) {
    text(
      "status",
      switching
        ? "Disconnecting"
        : active.busy
          ? "Working"
          : active.mode === "direct"
            ? "Direct editing"
            : active.editing
              ? "Review changes"
              : "Read-only",
    );
    const current = assistants.find((a) => a.id === active.assistantId);
    text("title", (current ? name(current) : active.label) + " · " + active.project);
    text("detail", active.origin + " · Keep this app open during your session.");
    text("target", request ? "Next request · " + request.project + " on " + request.origin : "");
    text("disconnect", active.busy ? "Wait and disconnect" : "Disconnect");
    show("stop", active.busy);
  } else if (chat && !editors.length) {
    text("status", "Chat detected");
    text("title", `${name(chat)} is ready`);
    text(
      "detail",
      latest.rememberedCodex
        ? "Keep one project open in the paired browser. For manual pairing, choose Pliant → Connect assistant… in the editor."
        : "In your project, choose Pliant → Connect assistant… to finish pairing.",
    );
  } else {
    text(
      "status",
      editors.length
        ? "Connection request"
        : assistants.length
          ? "Assistant ready"
          : "Waiting for setup",
    );
    text(
      "title",
      request
        ? request.project
        : editors.length
          ? "Choose a project"
          : assistants.length
            ? "Connect your editor"
            : "Connect an assistant",
    );
    text(
      "detail",
      request
        ? request.origin
        : editors.length
          ? "Choose the number shown in your editor."
          : "Keep this app open and follow the steps below.",
    );
  }
  show("proposal", !!request);
  show("match", !!request);
  if (request) {
    text("approve", client ? "Connect " + name(client) : "Connect");
    text("code", request.code);
  }
  text(
    "hint",
    active
      ? "Disconnect above before switching projects or assistants."
      : !assistants.length
        ? "Start your assistant with Pliant enabled, or set it up below."
        : "",
  );
  element("approve").disabled = !!active || !client || !request || locked;
  element("setup-codex").disabled = locked;
  for (const id of ["reject", "disconnect", "stop", "extension"]) element(id).disabled = locked;
  brand.dataset.busy = String(!!locked);
}

let sequence = 0;
async function refresh() {
  const rev = ++sequence;
  const data = await bridge.read();
  if (rev !== sequence) return;
  const first = !latest;
  const incoming = !latest?.editors.length && data.editors.length;
  latest = data;
  if (first) guide(data.assistants[0]?.label ?? labels[0]);
  render();
  const compact = !!data.active || (data.editors.length > 0 && data.assistants.length > 0);
  // Only change the disclosure on entry and exit, never on each status update.
  if (element("options-title").hidden === compact) {
    element("options").open = !compact;
    show("options-title", compact);
  }
  if (incoming) window.scrollTo(0, 0);
}

async function run(action) {
  if (inFlight) return;
  inFlight = true;
  show("error", false);
  render();
  try {
    await action();
    await refresh();
  } catch (error) {
    text("error", error?.message ?? String(error));
    show("error", true);
    element("error").scrollIntoView({ block: "nearest" });
  } finally {
    inFlight = false;
    render();
  }
}

for (const button of document.querySelectorAll("nav button")) {
  button.onclick = () => guide(button.textContent);
}
for (const button of document.querySelectorAll("[data-copy]")) {
  button.onclick = () =>
    run(async () => {
      await bridge.copy(button.dataset.copy, setup);
      text("copied", "Copied to clipboard.");
    });
}
for (const id of ["local", "web"]) element(id).onclick = () => run(() => bridge.open(id));
element("setup-codex").onclick = () =>
  run(async () => {
    const changed = await bridge.setupCodex();
    show("setup-codex", false);
    text(
      "codex-result",
      changed
        ? "Pliant is set up. Restart Codex to load the new settings."
        : "Pliant is already set up. Start a new chat in Codex.",
    );
  });
element("extension").onclick = () =>
  run(async () => {
    const saved = await bridge.extension();
    text("copied", saved ? "Extension saved. Install it in Claude Desktop." : "");
  });
for (const select of [assistant, editor]) {
  select.onchange = () => {
    if (select === assistant) manual = true;
    select.dataset.picked = select.value;
    render();
  };
}
element("change-chat").onclick = () => {
  manual = true;
  assistant.value = "";
  render();
  assistant.focus();
};
element("approve").onclick = () => {
  const id = assistant.value;
  const tab = editor.value;
  const key = suggestionKey;
  const savePairing = !remember.disabled && remember.checked;
  return run(() => bridge.approve(id, tab, key, savePairing));
};
element("forget-codex").onclick = () => {
  remember.checked = false;
  return run(() => bridge.forgetCodex());
};
element("reject").onclick = () => run(() => bridge.reject(editor.value));
element("disconnect").onclick = () => run(() => bridge.disconnect(false));
element("stop").onclick = () => run(() => bridge.disconnect(true));
bridge.observe(refresh);
await refresh();
