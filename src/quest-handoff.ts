import { signalServer, startHandoff } from "./quest-handoff-session";
import "./quest-handoff.css";

type Port = {
  ready: () => boolean;
  encode: () => Promise<{ name: string; data: ArrayBuffer }>;
  open: (file: File) => Promise<boolean>;
  notify: (message: string, error?: boolean) => void;
};

export function questHandoff(port: Port) {
  const dialog = document.createElement("dialog");
  dialog.id = "quest-handoff";
  dialog.setAttribute("aria-labelledby", "handoff-heading");
  dialog.innerHTML = `
    <h2 id="handoff-heading">Quest handoff</h2>
    <p role="status"></p>
    <div id="handoff-options" hidden>
      <button type="button" id="handoff-create">Create a code to send this project</button>
      <form>
        <label for="handoff-entry">Or receive a project</label>
        <div>
          <input id="handoff-entry" type="text" inputmode="numeric" autocomplete="off" pattern="[0-9]{8}" maxlength="8" placeholder="8-digit code" required>
          <button type="submit">Pair</button>
        </div>
      </form>
    </div>
    <output id="handoff-code" hidden></output>
    <progress hidden></progress>
    <div class="dialog-actions">
      <button type="button" id="handoff-cancel">Close</button>
      <button type="button" id="handoff-confirm" hidden></button>
    </div>`;
  document.body.append(dialog);
  function control<T extends HTMLElement>(selector: string) {
    const node = dialog.querySelector<T>(selector);
    if (!node) throw Error(`Missing handoff control ${selector}`);
    return node;
  }
  const status = control("p");
  const options = control("#handoff-options");
  const create = control<HTMLButtonElement>("#handoff-create");
  const entry = control<HTMLInputElement>("input");
  const codeBox = control("output");
  const progress = control<HTMLProgressElement>("progress");
  const cancel = control<HTMLButtonElement>("#handoff-cancel");
  const confirm = control<HTMLButtonElement>("#handoff-confirm");
  let stop: (() => void) | undefined;
  function clear() {
    options.hidden = codeBox.hidden = progress.hidden = confirm.hidden = true;
    confirm.onclick = null;
    codeBox.textContent = "";
  }
  function reset() {
    stop?.();
    stop = undefined;
    clear();
    entry.value = "";
    cancel.textContent = "Close";
  }
  function message(text: string) {
    clear();
    status.textContent = text;
  }
  function showCode(text: string) {
    codeBox.textContent = text;
    codeBox.hidden = false;
  }
  function action(label: string, run: () => void) {
    confirm.textContent = label;
    confirm.onclick = run;
    confirm.hidden = false;
    confirm.focus();
  }
  const ready = () => {
    if (port.ready()) return true;
    port.notify("Finish the current action before handing off a project.", true);
    return false;
  };
  async function open(file: File) {
    dialog.close();
    if (!ready()) return;
    try {
      if (await port.open(file))
        port.notify(`Received ${file.name} · Save As to keep your own copy.`);
    } catch (error) {
      port.notify(error instanceof Error ? error.message : "Could not open that project.", true);
    }
  }
  function failed(text: string) {
    reset();
    status.textContent = text;
    options.hidden = false;
  }
  function begin(code?: string) {
    reset();
    message("Starting a private connection…");
    cancel.textContent = "Cancel";
    try {
      stop = startHandoff(
        {
          encode: port.encode,
          status: message,
          failed,
          pairing(value) {
            message(
              "Enter this code on the receiving device within two minutes. Keep both windows open.",
            );
            showCode(value);
          },
          confirm(check, approve) {
            message("Compare the check below on both devices. Continue only if they match.");
            showCode(check);
            action(code ? "Accept copy" : "Send copy", approve);
          },
          progress(bytes, size) {
            if (progress.hidden) {
              message(code ? "Receiving a project copy…" : "Sending a project copy…");
              progress.max = size;
              progress.hidden = false;
            }
            progress.value = bytes;
          },
          complete(file) {
            cancel.textContent = "Close";
            if (file) {
              message(
                "Received " +
                  file.name +
                  ". Open this copy to replace the current workspace, or close to discard it.",
              );
              action("Open copy", () => void open(file));
            } else
              message("Copy delivered. Your original project and save location are unchanged.");
          },
        },
        code,
      );
    } catch (error) {
      failed(error instanceof Error ? error.message : "Could not start a connection.");
    }
  }
  create.onclick = () => begin();
  control<HTMLFormElement>("form").onsubmit = (event) => {
    event.preventDefault();
    begin(entry.value);
  };
  cancel.onclick = () => dialog.close();
  dialog.onclose = reset;
  window.addEventListener("pagehide", reset);
  return {
    show() {
      if (!ready()) return;
      reset();
      dialog.showModal();
      if (!window.isSecureContext || typeof RTCPeerConnection === "undefined") {
        message("Open both devices in a WebRTC browser using trusted HTTPS or localhost.");
        return;
      }
      const check = new AbortController();
      stop = () => check.abort();
      message("Checking local pairing…");
      void signalServer(
        { action: "probe" },
        AbortSignal.any([check.signal, AbortSignal.timeout(5000)]),
      )
        .then((result) => {
          if (!result.enabled) throw Error();
          if (check.signal.aborted) return;
          message(
            "Send a .form copy between devices on the same Wi-Fi. Open Quest handoff on both devices before entering VR.",
          );
          options.hidden = false;
          create.focus();
        })
        .catch(() => {
          if (!check.signal.aborted)
            message(
              "Open both devices on the same Pliant Sculpt server with CENTRA_HANDOFF=1. Pairing requires a connection to that server. You can also transfer a .form copy manually.",
            );
        });
    },
    dispose() {
      reset();
      window.removeEventListener("pagehide", reset);
      dialog.remove();
    },
  };
}
