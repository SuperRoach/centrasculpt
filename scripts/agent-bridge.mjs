import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import packageMetadata from "../package.json" with { type: "json" };
import { protocols } from "./agent-protocol.mjs";
import { hasImage, isWrite, schemaFingerprint, validateCall } from "./agent-schemas.mjs";

const HEARTBEAT_MS = 2500;
const RECONNECT_GRACE_MS = 30_000;

export async function startAgentBridge({
  origin = "http://127.0.0.1:5173",
  port = 0,
  timeout = 12000,
  installed = false,
  host = "127.0.0.1",
  allowedHostnames = [new URL(origin).hostname],
} = {}) {
  // The installed host already authenticates a single local assistant over IPC.
  // Do not discover development worktrees or publish its bridge credentials.
  const checkout = installed ? undefined : (await import("./agent-discovery.mjs")).checkout;
  const heartbeatLimit = installed ? 10000 : HEARTBEAT_MS;
  const profile = process.env.CENTRA_AGENT_PROFILE === "1";
  const token = randomBytes(32).toString("hex"),
    browserToken = randomBytes(32).toString("hex"),
    sessionId = randomUUID();
  const buildVersion = packageMetadata.version;
  let approved = false,
    editing = false,
    owner = null,
    project = null,
    pending = null,
    heartbeat = 0,
    editorBusy = false;
  const fail = (message) => ({ ok: false, error: { code: "agent_access", message } });
  function failPending(message) {
    if (pending) {
      clearTimeout(pending.timer);
      pending.resolve(fail(message));
      pending = null;
    }
  }
  function revoke(message = "Access revoked; approve a new connection in the editor.") {
    approved = editing = false;
    owner = project = null;
    editorBusy = false;
    failPending(message);
  }
  function checkHeartbeat() {
    const idle = Date.now() - heartbeat;
    if (!owner || idle <= heartbeatLimit) return;
    if (installed || !project || idle > heartbeatLimit + RECONNECT_GRACE_MS)
      revoke("Editor disconnected.");
    else {
      approved = false;
      failPending("Editor disconnected during request. Inspect the scene before retrying.");
    }
  }
  const server = createServer(async (req, res) => {
    const send = (code, value) => {
      res.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify(value));
    };
    try {
      let requestOrigin;
      try {
        requestOrigin = new URL(req.headers.origin);
      } catch {
        requestOrigin = null;
      }
      if (
        requestOrigin?.protocol !== "http:" ||
        requestOrigin.port !== new URL(origin).port ||
        !allowedHostnames.includes(requestOrigin.hostname) ||
        req.headers.host !== `${requestOrigin.hostname}:${server.address().port}`
      )
        return send(403, fail("Wrong host or origin."));
      res.setHeader("Access-Control-Allow-Origin", requestOrigin.origin);
      res.setHeader("Vary", "Origin");
      if (req.method === "OPTIONS") {
        res.setHeader("Access-Control-Allow-Headers", "authorization, content-type");
        res.setHeader("Access-Control-Allow-Methods", "POST");
        return send(200, {});
      }
      if (req.method !== "POST") return send(405, fail("Use POST."));
      const browser = req.headers.authorization === `Bearer ${browserToken}`;
      if (!browser && req.headers.authorization !== `Bearer ${token}`)
        return send(401, fail("Invalid temporary credentials."));
      if (req.url.startsWith("/preview-image?")) {
        const query = new URL(req.url, "http://127.0.0.1").searchParams;
        if (
          !browser ||
          !approved ||
          Date.now() - heartbeat > heartbeatLimit ||
          owner !== query.get("client") ||
          !pending ||
          !hasImage(pending.job.name) ||
          pending.job.id !== query.get("id") ||
          pending.image ||
          pending.uploading ||
          Date.now() >= pending.job.deadline ||
          req.headers["content-type"] !== "image/png"
        )
          return send(403, fail("Preview upload is not authorised for this request."));
        const request = pending;
        request.uploading = true;
        try {
          const chunks = [];
          let bytes = 0;
          for await (const chunk of req) {
            bytes += chunk.length;
            if (bytes > 524288) return send(413, fail("Preview exceeds 512 KiB."));
            chunks.push(chunk);
          }
          const png = Buffer.concat(chunks);
          if (pending !== request || !approved || Date.now() >= request.job.deadline)
            return send(409, fail("Preview expired."));
          if (
            png.length < 33 ||
            !png.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ||
            png.toString("ascii", 12, 16) !== "IHDR" ||
            png.readUInt32BE(16) < 64 ||
            png.readUInt32BE(16) > 512 ||
            png.readUInt32BE(20) < 64 ||
            png.readUInt32BE(20) > 512 ||
            (request.job.name !== "get_preview_image" &&
              (png.readUInt32BE(16) !== request.job.args.width ||
                png.readUInt32BE(20) !== request.job.args.height))
          )
            return send(400, fail("Invalid PNG or dimensions."));
          request.image = {
            data: png.toString("base64"),
            mimeType: "image/png",
            bytes,
            width: png.readUInt32BE(16),
            height: png.readUInt32BE(20),
          };
          return send(200, {});
        } finally {
          request.uploading = false;
        }
      }
      let body = "";
      // Authenticated editor results can include the full before/after recipe receipt.
      // Keep caller-supplied requests at 64 KiB and bound the separate result channel.
      const resultUpload =
        browser && req.url === "/result" && pending?.delivered && !hasImage(pending.job.name);
      const limit = resultUpload ? 524288 : 65536;
      for await (const chunk of req) {
        body += chunk;
        if (Buffer.byteLength(body) > limit)
          return send(
            413,
            fail(
              resultUpload
                ? "Editor result exceeds 512 KiB; request a summary receipt."
                : "Request exceeds 64 KiB.",
            ),
          );
      }
      const data = JSON.parse(body);
      if (browser) {
        if (typeof data.client !== "string" || data.client.length > 128)
          return send(400, fail("Browser client required."));
        const projectId = data.projectId ?? null;
        if (
          projectId !== null &&
          (typeof projectId !== "string" || !projectId || projectId.length > 128)
        )
          return send(400, fail("Invalid project ID."));
        checkHeartbeat();
        if (req.url === "/approve") {
          if (owner && owner !== data.client)
            return send(409, fail("Another editor is connected. Revoke it first."));
          const newConnection = !approved || owner !== data.client;
          if (owner && project !== projectId) failPending("The approved project changed.");
          owner = data.client;
          project = projectId;
          approved = true;
          editing = data.editing === true;
          heartbeat = Date.now();
          if (newConnection) editorBusy = false;
          if (newConnection && !installed)
            console.info(
              `[Pliant] Browser connected from ${req.headers.origin ?? "unknown origin"} (${editing ? "editing enabled" : "read-only"}).`,
            );
          if (!editing && pending && isWrite(pending.job.name))
            failPending("Editing permission revoked.");
          return send(200, { approved, editing });
        }
        if (owner !== data.client) return send(403, fail("This editor has not been approved."));
        if (req.url === "/revoke") {
          revoke();
          return send(200, {});
        }
        if (project !== projectId) {
          revoke("Project changed; approve the connection again.");
          return send(403, fail("Project changed; approve the connection again."));
        }
        if (req.url === "/permission" && approved) {
          editing = data.editing === true;
          if (!editing && pending && isWrite(pending.job.name))
            failPending("Editing permission revoked.");
          return send(200, { approved, editing });
        }
        if (req.url === "/poll") {
          if (data.resume === true && pending?.delivered)
            failPending("Editor connection was interrupted. Inspect the scene before retrying.");
          approved = true;
          heartbeat = Date.now();
          editorBusy = data.busy === true;
          const job = pending && !pending.delivered && data.ready !== false ? pending.job : null;
          if (pending && job) {
            pending.delivered = true;
            if (profile) pending.deliveredAt = performance.now();
          }
          return send(200, { approved, editing, job });
        }
        if (req.url === "/result" && approved && pending && pending.job.id === data.id) {
          clearTimeout(pending.timer);
          if (typeof data.busy === "boolean") editorBusy = data.busy;
          if (hasImage(pending.job.name) && data.result?.ok) {
            const image = pending.image;
            if (
              !image ||
              data.result.value?.bytes !== image.bytes ||
              data.result.value?.mimeType !== image.mimeType ||
              data.result.value?.width !== image.width ||
              data.result.value?.height !== image.height
            )
              data.result = fail("Missing preview image or inconsistent metadata.");
            else data.result.image = { data: image.data, mimeType: image.mimeType };
          }
          if (profile) {
            const now = performance.now();
            console.info(
              `[centra-agent-profile] ${JSON.stringify({
                name: pending.job.name,
                queuedMs: pending.deliveredAt - pending.queuedAt,
                dispatchedMs: now - pending.deliveredAt,
              })}`,
            );
          }
          pending.resolve(data.result);
          pending = null;
          return send(200, {});
        }
        return send(409, fail("Request expired or unsupported."));
      }
      if (data.protocol !== undefined && !protocols.includes(data.protocol))
        return send(
          409,
          fail(
            "Incompatible Pliant bridge protocol. Restart both processes from the same checkout.",
          ),
        );
      if (req.url === "/status") {
        checkHeartbeat();
        const state = approved
          ? editing
            ? "editing"
            : "read_only"
          : owner
            ? "reconnecting"
            : "approval_required";
        return send(200, {
          ok: true,
          value: {
            state,
            checkout,
            protocols,
            protocol: data.protocol ?? null,
            origin,
            sessionId,
            buildVersion,
            schemaFingerprint,
            busy: !!pending || editorBusy,
            requestPending: !!pending,
            editorBusy,
            nextAction:
              state === "editing"
                ? pending
                  ? "Wait for the current transport request to finish, then use list_agent_jobs to recover its receipt."
                  : editorBusy
                    ? "Use list_agent_jobs to discover active work and poll its receipt."
                    : "Read scene_summary and edit directly or use an optional review proposal."
                : state === "read_only"
                  ? pending
                    ? "Wait for the current transport request to finish."
                    : editorBusy
                      ? "Use list_agent_jobs to inspect active work."
                      : "Inspect the scene. Enable Allow editing only for changes."
                  : state === "reconnecting"
                    ? "Wait for the same approved editor to reconnect."
                    : "Approve connection in the active editor.",
          },
        });
      }
      // The browser owns the grant. A closing local adapter can release its own
      // outstanding request, but cannot revoke another adapter or a background job.
      const agentClient = req.headers["x-centra-agent-client"];
      if (
        agentClient !== undefined &&
        (typeof agentClient !== "string" || agentClient.length > 128)
      )
        return send(400, fail("Invalid agent client ID."));
      if (req.url === "/disconnect") {
        if (agentClient && pending?.agentClient === agentClient)
          failPending("Agent disconnected during request. Use list_agent_jobs to recover.");
        return send(200, {});
      }
      if (req.url !== "/call") return send(404, fail("Unknown endpoint."));
      delete data.protocol;
      const call = validateCall(data);
      checkHeartbeat();
      if (!approved)
        return send(
          403,
          fail(
            owner
              ? "Editor reconnecting. Retry when Agent Access shows Connected."
              : "Approve connection in the active editor first.",
          ),
        );
      if (isWrite(call.name) && !editing)
        return send(403, fail("Read-only connection. Enable editing in the browser."));
      if (pending) return send(409, fail("busy: another agent operation is active."));
      const { waitForApply: _wait, ...requestArgs } = call.args;
      const requestFingerprint = createHash("sha256")
        .update(JSON.stringify({ name: call.name, args: requestArgs }))
        .digest("hex");
      const result = await new Promise((resolve) => {
        pending = {
          resolve,
          agentClient,
          ...(profile ? { queuedAt: performance.now() } : {}),
          delivered: false,
          job: {
            ...call,
            requestFingerprint,
            write: isWrite(call.name),
            id: randomUUID(),
            deadline: Date.now() + timeout - 2000,
          },
          timer: setTimeout(() => {
            if (project) failPending("Operation timed out. Inspect the scene before retrying.");
            else revoke("Operation timed out; access revoked. Query again after reconnecting.");
          }, timeout),
        };
        res.on("close", () => {
          if (!res.writableEnded && pending?.resolve === resolve) {
            failPending("Agent disconnected during request. Use list_agent_jobs to recover.");
          }
        });
      });
      return send(200, result);
    } catch (error) {
      if (!res.headersSent) send(400, fail(`Malformed request: ${error.message}`));
    }
  });
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, resolve);
  });
  const url = `http://${new URL(origin).hostname}:${server.address().port}`;
  const directory = installed ? null : await mkdtemp(join(tmpdir(), "centra-agent-"));
  const sessionFile = directory && join(directory, "session.json");
  if (sessionFile)
    await writeFile(
      sessionFile,
      JSON.stringify({
        url,
        token,
        origin,
        sessionId,
        buildVersion,
        schemaFingerprint,
        checkout,
        protocols,
        pid: process.pid,
      }),
      {
        mode: 0o600,
      },
    );
  const watchdog = setInterval(checkHeartbeat, 500);
  let closing;
  return {
    url,
    urlForHostname(name) {
      if (!allowedHostnames.includes(name)) throw new Error("Host is not allowed.");
      return `http://${name}:${server.address().port}`;
    },
    token,
    browserToken,
    sessionFile,
    close() {
      closing ??= (async () => {
        clearInterval(watchdog);
        revoke("Development bridge stopped.");
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
        if (directory) await rm(directory, { recursive: true, force: true });
      })();
      return closing;
    },
  };
}
