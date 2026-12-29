import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { app, BrowserWindow, clipboard, dialog, ipcMain, protocol, session, shell } from "electron";
import { approvalLine, setupCodex } from "./codex-setup.mjs";
import { claudeExtension } from "./extension.mjs";
import { startHost } from "./host.mjs";
import { clientConfig, helperName, labels } from "./setup.mjs";

const page = "pliant://connector/index.html";
const web = "https://pliantsculpt.com/";
const resources = app.isPackaged ? process.resourcesPath : join(app.getAppPath(), "../resources");
// Put the Windows helper beside the app so the Windows signing step covers both.
const helper = join(
  app.isPackaged && process.platform === "win32" ? dirname(process.execPath) : resources,
  helperName(process.platform),
);
let win,
  host,
  closing = false,
  exiting = false;

function bind(channel, callback) {
  ipcMain.handle(channel, (event, ...args) => {
    const frame = event.senderFrame;
    if (
      !win ||
      win.isDestroyed() ||
      event.sender !== win.webContents ||
      !frame ||
      frame !== win.webContents.mainFrame ||
      frame.url !== page
    ) {
      throw new Error("Access denied.");
    }
    return callback(...args);
  });
}

async function extension() {
  const result = await dialog.showSaveDialog(win, {
    title: "Save Claude Desktop extension",
    defaultPath: join(app.getPath("downloads"), "Pliant.mcpb"),
    filters: [{ name: "Claude Desktop extension", extensions: ["mcpb"] }],
  });
  if (result.canceled) return false;
  const binary = await readFile(helper);
  await writeFile(result.filePath, claudeExtension(binary, app.getVersion(), process.platform));
  return true;
}

function focus() {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function serveUI() {
  const types = new Map([
    ["index.html", "text/html; charset=utf-8"],
    ["index.js", "application/javascript"],
    ["index.css", "text/css"],
    ["dm-sans-latin-wght-normal.woff2", "font/woff2"],
    ["space-grotesk-latin-wght-normal.woff2", "font/woff2"],
  ]);
  protocol.handle("pliant", async (request) => {
    const file = new URL(request.url).pathname.slice(1);
    if (
      request.method !== "GET" ||
      !types.has(file) ||
      request.url !== "pliant://connector/" + file
    )
      return new Response(null, { status: 404 });
    return new Response(await readFile(join(app.getAppPath(), "ui", file)), {
      headers: {
        "Content-Type": types.get(file),
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy":
          "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
      },
    });
  });
}

async function start() {
  // A mounted disk image or a translocated app gives clients a temporary command path.
  if (
    app.isPackaged &&
    process.platform === "darwin" &&
    (process.execPath.includes("/AppTranslocation/") || process.execPath.startsWith("/Volumes/"))
  ) {
    throw new Error("Drag Pliant Connector to Applications, then open it from there.");
  }
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, respond) => respond(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  serveUI();
  host = await startHost({
    dist: join(resources, "editor"),
    onChange: () => {
      if (win && !win.isDestroyed()) win.webContents.send("changed");
    },
  });
  bind("read", () => ({ ...host.snapshot(), helper, version: app.getVersion() }));
  bind("open", (editor) => {
    if (editor === "local") return shell.openExternal(host.url);
    if (editor === "web") return shell.openExternal(web);
    throw new Error("Choose an editor.");
  });
  bind("copy", (field, label) => {
    if (!labels.includes(label)) throw new Error("Choose an assistant.");
    if (field === "command") clipboard.writeText(helper);
    else if (field === "argument") clipboard.writeText(label);
    else if (field === "approval" && label === "Codex") clipboard.writeText(approvalLine);
    else if (field === "config") clipboard.writeText(clientConfig(helper, label));
    else throw new Error("Unknown field.");
  });
  bind("setup-codex", () =>
    setupCodex(process.env.CODEX_HOME || join(app.getPath("home"), ".codex"), helper),
  );
  bind("extension", extension);
  bind("approve", (assistant, editor, suggestionKey, rememberCodex) =>
    host.approve(assistant, editor, suggestionKey, rememberCodex === true),
  );
  bind("forget-codex", () => host.forgetCodex());
  bind("reject", (editor) => host.reject(editor));
  bind("disconnect", (cancel) => host.disconnect(cancel === true));

  win = new BrowserWindow({
    title: "Pliant Connector",
    width: 700,
    height: 806,
    minWidth: 480,
    minHeight: 520,
    backgroundColor: "#fbfcf8",
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: join(app.getAppPath(), "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      devTools: !app.isPackaged,
    },
  });
  win.webContents.on("will-navigate", (event) => event.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.on("close", (event) => {
    if (!exiting) {
      event.preventDefault();
      app.quit();
    }
  });
  win.once("ready-to-show", focus);
  await win.loadURL(page);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  protocol.registerSchemesAsPrivileged([
    { scheme: "pliant", privileges: { standard: true, secure: true } },
  ]);
  app.on("second-instance", focus);
  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", (event) => {
    if (!host || exiting) return;
    event.preventDefault();
    if (closing) return;
    if (host.snapshot().active?.busy) {
      const response = dialog.showMessageBoxSync({
        message: "An assistant is working in Pliant.",
        detail:
          "Keep the connector open until the task finishes, or disconnect and stop pending work.",
        buttons: ["Keep open", "Disconnect and quit"],
        cancelId: 0,
        defaultId: 0,
      });
      if (response === 0) return;
    }
    closing = true;
    void host.close().finally(() => {
      exiting = true;
      app.quit();
    });
  });
  app
    .whenReady()
    .then(start)
    .catch((error) => {
      dialog.showErrorBox(
        "Pliant Connector could not start",
        error.code === "EADDRINUSE"
          ? "The editor address is already in use. Close the other connector and reopen the app. Your projects are still stored at the original address."
          : error.message,
      );
      app.quit();
    });
}
