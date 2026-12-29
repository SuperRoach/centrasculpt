import { randomInt, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { startAgentBridge } from "../scripts/agent-bridge.mjs";
import { schemaFingerprint, tools } from "../scripts/agent-schemas.mjs";
import { rememberedCodex } from "./remember-codex.mjs";
import { serveEditor } from "./runtime-editor.mjs";
import { failure, secret, serveAssistants, settings } from "./runtime-ipc.mjs";

const editorRoutes = new Set([
  "/approve",
  "/permission",
  "/poll",
  "/result",
  "/preview-image",
  "/revoke",
]);
const pairRoutes = new Set(["/pair", "/pair/status", "/pair/cancel"]);
const codexRoutes = new Set(["/codex/ready", "/codex/connect", "/codex/leave"]);
const lifetime = 120000;
const requestWindow = 60000;
const lease = 10000;
const local = "127.0.0.1";

async function readBody(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error("Request too large.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

// The inner bridge serves exactly one grant and is destroyed on every
// change of assistant, editor or project. Never forward caller-chosen headers.
function forward(grant, path, body, { assistant = false, png = false, signal } = {}) {
  const bridge = grant.bridge;
  return fetch(bridge.url + path, {
    method: "POST",
    redirect: "error",
    headers: {
      Origin: grant.localOrigin,
      Authorization: "Bearer " + (assistant ? bridge.token : bridge.browserToken),
      "Content-Type": png ? "image/png" : "application/json",
    },
    body,
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(14500)])
      : AbortSignal.timeout(4000),
  });
}

export async function startHost({
  dist,
  onChange = () => {},
  directory = settings,
  port = 43126,
  website = "https://pliantsculpt.com",
} = {}) {
  if (!dist || !/^https:\/\//.test(website) || new URL(website).origin !== website)
    throw new Error("Expected a built editor and one exact HTTPS origin.");
  const assistants = new Map();
  const remembered = rememberedCodex(directory, website);
  // Names are stable for this process, including when another chat disconnects.
  const assistantNumbers = new Map();
  const editors = new Map();
  let requester = null;
  let lastRelease;
  let active,
    starting = false,
    closed = false,
    closeAssistants,
    url;
  const closing = new Set();
  const notify = () => {
    if (!closed) onChange();
  };
  // A helper can be running for an idle chat. Only a real project/status
  // request from that helper is evidence for a selection, never a grant.
  function noteRequester(id, status) {
    if (closed || active || starting || assistants.get(id)?.label !== "Codex") return;
    // Verifying a just-ended session must not select it for the next project.
    if (status && !editors.size && lastRelease?.id === id && Date.now() < lastRelease.until) return;
    if (requester?.assistantId === id) {
      requester.until = Date.now() + requestWindow;
      return;
    }
    if (requester?.ambiguous) return;
    const until = Date.now() + requestWindow;
    // Never replace one chat with a later caller under the Connect button.
    requester = requester
      ? { ambiguous: true, until }
      : { assistantId: id, key: randomUUID(), until };
    notify();
  }
  function removeEditor(id) {
    if (!editors.delete(id)) return;
    requester = null;
    notify();
  }
  function snapshot() {
    return {
      rememberedCodex: remembered.enabled(),
      assistants: [...assistants.values()],
      requester: requester && { ...requester },
      editors: [...editors.values()].map(({ id, project, origin, code, canRemember }) => ({
        id,
        project,
        origin,
        code,
        canRemember,
      })),
      switching: starting || !!active?.stopping,
      active: active
        ? {
            assistantId: active.assistant.id,
            editorId: active.editor.id,
            label: active.assistant.label,
            origin: active.editor.origin,
            project: active.editor.project,
            busy: !!(active.requests || active.busy),
            editing: active.editing,
            mode: active.mode,
          }
        : null,
    };
  }
  function release(grant) {
    if (!grant || grant !== active) return;
    remembered.cancel();
    lastRelease = { id: grant.assistant.id, until: Date.now() + lease };
    requester = null;
    active = undefined;
    const cleanup = grant.bridge.close();
    closing.add(cleanup);
    void cleanup.finally(() => closing.delete(cleanup));
    notify();
  }
  function expire() {
    const now = Date.now();
    if (requester && now >= requester.until) {
      requester = null;
      notify();
    }
    for (const [id, editor] of editors) if (now >= editor.expires) removeEditor(id);
    if (active && now >= active.until) release(active);
  }
  async function approve(assistantId, editorId, suggestionKey, remember = false) {
    expire();
    const editor = editors.get(editorId);
    if (remember && (!editor?.canRemember || assistants.get(assistantId)?.label !== "Codex"))
      throw new Error("Choose Codex and a supported website browser.");
    await activate(assistantId, editor, suggestionKey, remember);
  }
  async function activate(assistantId, editor, suggestionKey, remember, attempt) {
    const assistant = assistants.get(assistantId);
    if (!editor || !assistant || closed)
      throw new Error("Choose a running assistant and a current project request.");
    if (active || starting) throw new Error("Disconnect the current session before switching.");
    // A renderer refresh may be queued when the user presses Connect.
    const matches = () =>
      (attempt ? remembered.valid(attempt) && !editors.size : editors.get(editor.id) === editor) &&
      (suggestionKey === undefined ||
        (requester?.key === suggestionKey &&
          requester?.assistantId === assistantId &&
          Date.now() < requester.until));
    if (!matches()) throw new Error("The chat request changed. Check the assistant and try again.");
    starting = true;
    notify();
    try {
      const bridge = await startAgentBridge({ origin: url, installed: true });
      if (closed || !assistants.has(assistantId) || !matches() || editor.expires <= Date.now()) {
        await bridge.close();
        throw new Error("Connection changed. Connect again.");
      }
      let browserKey;
      if (remember) {
        try {
          browserKey = remembered.remember();
        } catch {
          await bridge.close();
          throw new Error(
            "Couldn’t remember this browser. Uncheck Remember pairing to connect once.",
          );
        }
      }
      editors.delete(editor.id);
      requester = null;
      active = {
        editor,
        assistant,
        localOrigin: url,
        bridge,
        token: secret(),
        browserKey,
        attempt,
        collected: !!attempt,
        client: null,
        editing: false,
        mode: "read-only",
        busy: false,
        requests: 0,
        until: Date.now() + lease,
      };
      return active;
    } finally {
      starting = false;
      notify();
    }
  }
  function forgetCodex() {
    remembered.forget();
    if (active) active.browserKey = undefined;
    notify();
  }
  async function disconnect(cancel = false) {
    const grant = active;
    if (!grant || !grant.client) return release(grant);
    grant.stopping = cancel ? "cancel" : grant.stopping || "wait";
    notify();
    const deadline = Date.now() + 30000;
    while (active === grant && !closed) {
      if (Date.now() >= deadline)
        throw new Error("Work is still stopping. Check the editor before switching.");
      await delay(100);
    }
  }
  // Only the explicit Codex tool can start a short invitation. Normal
  // status probes and scene discovery continue to suggest a chat only.
  async function connectCodex(id, signal) {
    if (assistants.get(id)?.label !== "Codex") return failure("Use Codex to request pairing.");
    if (active || starting) {
      if (starting || (active?.attempt && !active.ready && active.assistant.id !== id))
        remembered.cancel();
      if (active?.assistant.id !== id || !active.client)
        return failure("Another connection is in progress. Check Pliant Connector.");
      return call(id, "get_connection_status", {}, signal);
    }
    noteRequester(id, false);
    const attempt = !editors.size && requester?.assistantId === id && remembered.start(id, signal);
    if (attempt) {
      try {
        while (!closed && assistants.has(id) && remembered.valid(attempt)) {
          if (active?.attempt === attempt) {
            if (active.ready) {
              active.attempt = undefined;
              return call(id, "get_connection_status", {}, signal);
            }
          } else if (active || editors.size || requester?.assistantId !== id) break;
          await delay(75);
        }
      } finally {
        if (active?.attempt === attempt) release(active);
        if (remembered.valid(attempt)) remembered.cancel();
      }
    }
    return call(id, "get_connection_status", {}, signal);
  }
  async function call(id, name, args, signal) {
    expire();
    // Local control calls bypass the modelling bridge's validateCall. Check
    // their arguments here regardless of which helper version sent them.
    if (name === "connect_to_pliant") {
      if (!args || typeof args !== "object" || Array.isArray(args) || Object.keys(args).length)
        return failure("This connection request takes no arguments.");
      return connectCodex(id, signal);
    }
    if (
      name === "get_connection_status" &&
      !tools.get_connection_status.schema.safeParse(args).success
    )
      return failure("Invalid connection status request.");
    const grant = active;
    const status = name === "get_connection_status";
    const connectionName = assistants.get(id)?.connectionName;
    if (status && args?.selectSessionId !== undefined)
      return failure("Use Pliant Connector to choose the assistant and editor.");
    if (grant?.assistant.id !== id || !grant.client || grant.stopping) {
      if (status || name === "scene_summary") noteRequester(id, status);
      const nextAction =
        requester?.assistantId === id
          ? `Pliant detected ${connectionName}. Choose Pliant → Connect assistant… in the editor if needed. Confirm the matching number and project in Pliant Connector. Access starts read-only.`
          : `In Pliant Connector, choose ${connectionName} if asked. Check the project and matching number, then connect.`;
      return status
        ? {
            ok: true,
            value: {
              state: "approval_required",
              connectionId: id.slice(0, 8),
              connectionName,
              nextAction,
            },
          }
        : failure(nextAction);
    }
    grant.requests++;
    notify();
    try {
      const response = await forward(
        grant,
        status ? "/status" : "/call",
        JSON.stringify({ name, args, protocol: 1 }),
        { assistant: true, signal },
      );
      const result = await response.json();
      if (grant !== active) return failure("Approval expired. Check the project before retrying.");
      if (status && result.ok) {
        result.value.connectionId = id.slice(0, 8);
        result.value.connectionName = connectionName;
        result.value.mode = grant.mode;
        result.value.origin = grant.editor.origin;
        result.value.nextAction = grant.editing
          ? grant.mode === "review"
            ? "Wait for approval before applying a reviewed action."
            : "Direct editing is enabled for this session."
          : "Read-only. The user can enable editing in the editor.";
      }
      return result;
    } finally {
      grant.requests--;
      notify();
    }
  }
  async function handle(req, res) {
    const send = (status, data) => {
      res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify(data));
    };
    const deny = (message = "Connection expired. Connect again.", status = 403) =>
      send(status, failure(message));
    if (
      closed ||
      !url ||
      req.headers.host !== new URL(url).host ||
      !req.url.startsWith("/") ||
      req.url.startsWith("//")
    )
      return deny("Unexpected host.");
    if (!req.url.startsWith("/mcp/")) return serveEditor(req, res, dist);
    const origin = req.headers.origin;
    if (origin !== url && origin !== website) return deny("Unexpected editor origin.");
    const request = new URL(req.url, url);
    const path = request.pathname.slice(4);
    if (
      (!editorRoutes.has(path) && !pairRoutes.has(path) && !codexRoutes.has(path)) ||
      (request.search && path !== "/preview-image")
    )
      return deny("Unknown editor route.", 404);
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    if (req.method === "OPTIONS") {
      res.setHeader("Access-Control-Allow-Methods", "POST");
      res.setHeader("Access-Control-Allow-Headers", "authorization, content-type");
      if (req.headers["access-control-request-private-network"] === "true")
        res.setHeader("Access-Control-Allow-Private-Network", "true");
      return res.writeHead(204).end();
    }
    const png = path === "/preview-image";
    if (
      req.method !== "POST" ||
      req.headers["content-type"] !== (png ? "image/png" : "application/json")
    )
      return deny("Expected an editor request.", 400);
    const body = await readBody(
      req,
      png || path === "/result" ? 524288 : path === "/pair" ? 2048 : 4096,
    );
    const data = png ? {} : JSON.parse(body.toString("utf8"));
    const auth = req.headers.authorization;
    expire();
    if (codexRoutes.has(path)) {
      if (origin !== website || !remembered.trusted(auth)) return deny("Pair this browser again.");
      if (
        !/^[a-f0-9-]{36}$/i.test(data.tabId) ||
        typeof data.projectId !== "string" ||
        !data.projectId ||
        data.projectId.length > 128
      )
        return deny("Invalid editor.", 400);
      if (path === "/codex/ready") return send(200, remembered.ready(data.tabId, data.projectId));
      if (path === "/codex/leave") {
        remembered.leave(data.tabId);
        return send(200, {});
      }
    }
    if (path === "/pair" || path === "/codex/connect") {
      if (data.protocol !== 1 || data.schema !== schemaFingerprint)
        return deny(
          "The editor and connector need compatible versions. Save your work before updating either one.",
          409,
        );
      if (
        typeof data.projectId !== "string" ||
        !data.projectId ||
        data.projectId.length > 128 ||
        typeof data.project !== "string" ||
        !data.project.trim() ||
        data.project.length > 255
      )
        return deny("Check the project name.", 400);
      if (editors.size >= 8) return deny("Dismiss older requests in Pliant Connector.", 429);
      if (path === "/codex/connect") {
        const attempt = remembered.claim(data);
        if (!attempt || active || starting || editors.size || requester?.assistantId !== attempt.id)
          return deny("Check the project and chat in Pliant Connector.");
        const editor = {
          id: randomUUID(),
          project: data.project,
          projectId: data.projectId,
          origin,
          expires: attempt.until,
        };
        const next = await activate(attempt.id, editor, requester.key, false, attempt);
        return send(200, { assistant: next.assistant.label, token: next.token });
      }
      remembered.cancel();
      // The number distinguishes tabs for a visual check. Only the ticket
      // and the approved session can collect a grant. Older editors need six digits.
      const short = data.codeDigits === 3;
      let code;
      do {
        code = String(short ? randomInt(100, 1000) : randomInt(100000, 1000000));
      } while ([...editors.values()].some((e) => e.code === code));
      const editor = {
        id: randomUUID(),
        project: data.project,
        projectId: data.projectId,
        origin,
        canRemember: origin === website && data.rememberCodex === true,
        ticket: secret(),
        code,
        expires: Date.now() + lifetime,
      };
      editors.set(editor.id, editor);
      notify();
      return send(200, { code, ticket: editor.ticket });
    }
    const grant = active;
    if (pairRoutes.has(path)) {
      const match = (editor) => editor.origin === origin && auth === "Bearer " + editor.ticket;
      const pending = [...editors.values()].find(match);
      if (pending) {
        if (path === "/pair/cancel") removeEditor(pending.id);
        return send(200, { pending: true });
      }
      if (!grant || grant.collected || !match(grant.editor))
        return deny("Pairing declined or expired. Connect again.");
      grant.collected = true;
      if (path === "/pair/cancel") {
        release(grant);
        return send(200, {});
      }
      const browserKey = grant.browserKey;
      grant.browserKey = undefined;
      return send(200, { assistant: grant.assistant.label, token: grant.token, browserKey });
    }
    if (
      !grant ||
      !grant.collected ||
      grant.editor.origin !== origin ||
      auth !== "Bearer " + grant.token
    )
      return deny();
    if (path === "/revoke") {
      release(grant);
      return send(200, {});
    }
    if (grant.attempt && !remembered.valid(grant.attempt)) {
      release(grant);
      return deny();
    }
    if (!png && data.projectId !== grant.editor.projectId) {
      release(grant);
      return deny("Project changed. Connect again.");
    }
    if (path === "/approve") {
      if (
        grant.client ||
        !data.client ||
        typeof data.client !== "string" ||
        data.client.length > 128 ||
        data.editing !== false
      )
        return deny("Start a fresh connection in read-only mode.");
      grant.client = data.client;
    } else if (
      !grant.client ||
      (png ? request.searchParams.get("client") : data.client) !== grant.client
    )
      return deny();
    if (grant.stopping && path === "/permission") return deny("Disconnecting.");
    if (path === "/poll" && grant.stopping === "cancel") data.ready = false;
    const response = await forward(
      grant,
      path + request.search,
      png ? body : JSON.stringify(data),
      { png },
    );
    const result = await response.json();
    if (active !== grant) return deny();
    if (!response.ok) {
      if (response.status === 403 || path === "/approve") release(grant);
      return send(response.status, result);
    }
    if (path === "/permission") {
      grant.editing = result.editing;
      grant.mode = grant.editing ? (data.mode === "direct" ? "direct" : "review") : "read-only";
      notify();
    }
    if (path === "/poll") {
      grant.ready = true;
      grant.until = Date.now() + lease;
      if (
        typeof data.projectName === "string" &&
        data.projectName.trim() &&
        data.projectName.length <= 255 &&
        grant.editor.project !== data.projectName
      ) {
        grant.editor.project = data.projectName;
        notify();
      }
      if (grant.busy !== !!data.busy) {
        grant.busy = !!data.busy;
        notify();
      }
      if (grant.stopping && (grant.stopping === "cancel" || (!grant.requests && !result.job)))
        result.stopping = grant.stopping;
    }
    return send(response.status, result);
  }

  const server = createServer((req, res) => {
    void handle(req, res).catch(() => {
      if (res.headersSent) return res.destroy();
      res
        .writeHead(400, { "Content-Type": "application/json" })
        .end(JSON.stringify(failure("Invalid or interrupted editor request.")));
    });
  });
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, local, resolve);
  });
  url = "http://" + local + ":" + server.address().port;
  const watchdog = setInterval(expire, 500);
  async function close() {
    closed = true;
    clearInterval(watchdog);
    editors.clear();
    release(active);
    server.closeAllConnections();
    await Promise.all([closeAssistants?.(), new Promise((done) => server.close(done)), ...closing]);
  }
  try {
    closeAssistants = await serveAssistants({
      directory,
      call,
      attached(client) {
        const n = (assistantNumbers.get(client.label) ?? 0) + 1;
        assistantNumbers.set(client.label, n);
        assistants.set(client.id, { ...client, connectionName: `${client.label} ${n}` });
        notify();
      },
      detached(id) {
        assistants.delete(id);
        if (requester?.assistantId === id) requester = null;
        if (active?.assistant.id === id) release(active);
        notify();
      },
    });
  } catch (e) {
    await close();
    throw e;
  }
  return {
    url,
    snapshot,
    forgetCodex,
    approve,
    disconnect,
    reject: removeEditor,
    close,
  };
}
