import { type PrinterConnection, printerStatus, uploadGcode } from "./printer-api";
import "./printer.css";

type Port = {
  ready: () => boolean;
  notify: (message: string, error?: boolean) => void;
};

export function printerPanel(port: Port) {
  const dialog = document.createElement("dialog");
  dialog.id = "printer-panel";
  dialog.setAttribute("aria-labelledby", "printer-title");
  dialog.innerHTML = `
    <h2 id="printer-title">Printer</h2>
    <p>Export a 3MF or STL and slice it for this printer first. Pliant Sculpt can upload the resulting G-code. Start the print from your printer controls.</p>
    <label>Server
      <select>
        <option value="octoprint">OctoPrint</option>
        <option value="moonraker">Moonraker (Klipper)</option>
      </select>
    </label>
    <label>Server URL
      <input type="url" placeholder="https://printer.local" autocomplete="off" autocapitalize="none" spellcheck="false" />
    </label>
    <label>API key <span>Cleared when you close this panel</span>
      <input type="password" placeholder="If required" autocomplete="off" spellcheck="false" />
    </label>
    <label hidden class="printer-http"><input type="checkbox" />I trust this network. HTTP sends my key and file without encryption.</label>
    <div class="printer-check">
      <button type="button" id="printer-connect">Connect</button>
      <output aria-live="polite"></output>
    </div>
    <label>Sliced G-code
      <input type="file" accept=".gcode" />
    </label>
    <p id="printer-feedback" role="status"></p>
    <div class="dialog-actions">
      <button type="button" id="printer-close">Close</button>
      <button type="button" id="printer-upload" disabled>Upload G-code</button>
    </div>`;
  document.body.append(dialog);
  function field<T extends HTMLElement>(selector: string) {
    const el = dialog.querySelector<T>(selector);
    if (!el) throw Error(`Missing printer control ${selector}`);
    return el;
  }
  const server = field<HTMLSelectElement>("select");
  const warning = field<HTMLElement>(".printer-http");
  const address = field<HTMLInputElement>("[type=url]");
  const key = field<HTMLInputElement>("[type=password]");
  const http = field<HTMLInputElement>("[type=checkbox]");
  const file = field<HTMLInputElement>("[type=file]");
  const status = field<HTMLOutputElement>("output");
  const feedback = field<HTMLElement>("#printer-feedback");
  const connect = field<HTMLButtonElement>("#printer-connect");
  const upload = field<HTMLButtonElement>("#printer-upload");
  const close = field<HTMLButtonElement>("#printer-close");

  const settings = (): PrinterConnection => ({
    server: server.value === "octoprint" ? "octoprint" : "moonraker",
    address: address.value.trim(),
    key: key.value,
    allowHttp: http.checked,
  });
  let connected: PrinterConnection | undefined;
  let task: { controller: AbortController; uploading: boolean } | undefined;
  function update() {
    const needsConsent = /^http:/i.test(address.value.trim());
    warning.hidden = !needsConsent;
    for (const input of [server, address, key, http, file]) input.disabled = !!task;
    connect.textContent = connected ? "Refresh" : "Connect";
    connect.disabled = !!task || !address.value.trim() || (needsConsent && !http.checked);
    upload.disabled = !!task || !connected || !file.files?.length;
    close.textContent = task ? "Cancel and close" : "Close";
  }
  function reset() {
    connected = undefined;
    status.textContent = "Connect to check printer status.";
    feedback.textContent = "";
    update();
  }
  server.onchange = address.oninput = () => {
    // Never carry a key or an HTTP consent decision to a different destination.
    key.value = file.value = "";
    http.checked = false;
    reset();
  };
  key.oninput = http.onchange = reset;
  file.onchange = () => {
    feedback.textContent = "";
    update();
  };

  async function run(source?: File) {
    if (task || !dialog.open) return;
    const config = settings();
    if (
      source &&
      (!connected ||
        connected.address !== config.address ||
        connected.server !== config.server ||
        connected.key !== config.key ||
        connected.allowHttp !== config.allowHttp)
    ) {
      reset();
      return;
    }
    const request = new AbortController();
    task = { controller: request, uploading: !!source };
    const timeout = setTimeout(() => request.abort(), source ? 180000 : 15000);
    feedback.classList.remove("error");
    feedback.textContent = source ? "Uploading G-code…" : "";
    if (!source) status.textContent = "Checking printer status…";
    update();
    try {
      if (source) {
        const saved = await uploadGcode(config, source, request.signal);
        if (task?.controller !== request) return;
        feedback.textContent = `Uploaded ${saved}. Review the file at the printer before starting.`;
        file.value = "";
      } else {
        const job = await printerStatus(config, request.signal);
        if (task?.controller !== request) return;
        connected = config;
        const percent = job.percent === undefined ? "" : `${job.percent}%`;
        status.textContent = [job.state, job.name, percent].filter(Boolean).join(" · ");
      }
    } catch (error) {
      if (task?.controller !== request) return;
      reset();
      feedback.classList.add("error");
      feedback.textContent = request.signal.aborted
        ? "Printer request timed out."
        : error instanceof Error
          ? error.message
          : "Printer request failed.";
      if (source) feedback.textContent += " Check the printer’s file list before retrying.";
    } finally {
      clearTimeout(timeout);
      if (task?.controller === request) {
        task = undefined;
        update();
      }
    }
  }
  connect.onclick = () => void run();
  upload.onclick = () => {
    const source = file.files?.[0];
    if (source) void run(source);
  };
  close.onclick = () => dialog.close();
  function clear() {
    if (task?.uploading)
      port.notify(
        "Printer request cancelled. Check the printer’s file list before retrying.",
        true,
      );
    task?.controller.abort();
    task = undefined;
    key.value = file.value = "";
    http.checked = false;
    reset();
  }
  dialog.onclose = clear;
  window.addEventListener("pagehide", clear);

  return {
    show() {
      if (!port.ready()) {
        port.notify("Finish the current action before checking a printer.", true);
        return;
      }
      reset();
      dialog.showModal();
    },
    dispose() {
      window.removeEventListener("pagehide", clear);
      clear();
      dialog.remove();
    },
  };
}
