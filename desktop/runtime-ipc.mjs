// The helper and app communicate over one authenticated local stream per
// assistant process. The setup label is for display only. Browser JavaScript
// never sees the locator, IPC secret or any assistant identity credentials.
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { connect, createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { schemaFingerprint } from "../scripts/agent-schemas.mjs";
import { labels } from "./setup.mjs";

export const settings = join(homedir(), ".pliant-connector");
export const secret = () => randomBytes(32).toString("hex");
export const failure = (message) => ({ ok: false, error: { code: "agent_access", message } });
const wire = (socket, msg) => socket.write(JSON.stringify(msg) + "\n");

function receive(socket, limit, onMessage) {
  let buffer = "";
  socket.setEncoding("utf8");
  socket.on("error", () => socket.destroy());
  socket.on("data", (chunk) => {
    buffer += chunk;
    try {
      let end = buffer.indexOf("\n");
      while (end >= 0 && !socket.destroyed) {
        if (end > limit) return socket.destroy();
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 1);
        onMessage(JSON.parse(line));
        end = buffer.indexOf("\n");
      }
      if (buffer.length > limit) socket.destroy();
    } catch {
      socket.destroy();
    }
  });
}

export async function serveAssistants({ directory = settings, attached, detached, call }) {
  const key = secret();
  const file = join(directory, "active.json");
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const folder = process.platform === "win32" ? null : await mkdtemp(join(tmpdir(), "pliant-"));
  const endpoint = folder ? join(folder, "mcp") : "\\\\.\\pipe\\pliant-" + randomUUID();
  const sockets = new Set();
  const server = createServer((socket) => {
    sockets.add(socket);
    const id = randomUUID();
    let registered = false;
    const requests = new Map();
    socket.setTimeout(5000, () => socket.destroy());
    socket.once("close", () => {
      sockets.delete(socket);
      if (registered) detached(id);
      for (const controller of requests.values()) controller.abort();
    });
    receive(socket, 70000, (msg) => {
      if (!registered) {
        if (msg.key !== key || !labels.includes(msg.label)) return socket.destroy();
        if (msg.schema !== schemaFingerprint || msg.protocol !== 1) {
          socket.end(
            JSON.stringify({
              error:
                "Update Pliant Connector and restart the assistant. Reinstall the Claude extension if used.",
            }) + "\n",
          );
          return;
        }
        registered = true;
        socket.setTimeout(0);
        attached({ id, label: msg.label });
        wire(socket, { ready: true });
        return;
      }
      if (!Number.isSafeInteger(msg.id)) return socket.destroy();
      if (msg.cancel === true) return requests.get(msg.id)?.abort();
      if (requests.size >= 8 || requests.has(msg.id)) return socket.destroy();
      const controller = new AbortController();
      requests.set(msg.id, controller);
      void call(id, msg.name, msg.args, controller.signal)
        .catch(() => failure("The connection ended. Check the project before retrying."))
        .then((result) => {
          requests.delete(msg.id);
          if (!socket.destroyed && !controller.signal.aborted) wire(socket, { id: msg.id, result });
        });
    });
  });
  const staging = file + "." + randomUUID();
  async function close() {
    for (const socket of sockets) socket.destroy();
    if (server.listening) await new Promise((done) => server.close(done));
    if (folder) await rm(folder, { recursive: true, force: true });
    await rm(staging, { force: true });
    const current = await readFile(file, "utf8").catch(() => null);
    if (current === JSON.stringify({ endpoint, key })) await rm(file, { force: true });
  }
  try {
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(endpoint, resolve);
    });
    await writeFile(staging, JSON.stringify({ endpoint, key }), { mode: 0o600, flag: "wx" });
    await rename(staging, file);
  } catch (e) {
    await close();
    throw e;
  }
  return close;
}

export function assistantLink(label, directory = settings) {
  const pending = new Map();
  let socket,
    ready = false,
    closed = false,
    timer,
    serial = 0;
  let message = "Open Pliant Connector, then select this assistant and approve the editor.";
  const retry = () => {
    if (!closed) timer = setTimeout(open, 1500);
  };
  async function open() {
    try {
      const { endpoint, key } = JSON.parse(await readFile(join(directory, "active.json"), "utf8"));
      if (closed) return;
      if (typeof endpoint !== "string" || !/^[0-9a-f]{64}$/.test(key)) return retry();
      socket = connect({ path: endpoint }, () =>
        wire(socket, { label, key, protocol: 1, schema: schemaFingerprint }),
      );
      socket.setTimeout(5000, () => socket.destroy());
      socket.once("close", () => {
        ready = false;
        for (const done of pending.values())
          done(failure("Disconnected. Check the project before retrying."));
        retry();
      });
      receive(socket, 1100000, (msg) => {
        if (msg.ready) {
          ready = true;
          socket.setTimeout(0);
        } else if (msg.error) message = msg.error;
        else pending.get(msg.id)?.(msg.result);
      });
    } catch {
      retry();
    }
  }
  void open();
  return {
    async call(name, args, signal) {
      if (!ready || closed || socket.destroyed) return failure(message);
      const id = ++serial;
      const frame = { id, name, args };
      if (Buffer.byteLength(JSON.stringify(frame)) > 65536)
        return failure("Request exceeds 64 KiB.");
      const limit = AbortSignal.any([signal, AbortSignal.timeout(16000)]);
      if (limit.aborted) return failure("Request cancelled.");
      return new Promise((resolve) => {
        const cancel = () => {
          if (!socket.destroyed) wire(socket, { id, cancel: true });
          pending.get(id)?.(failure("Request interrupted. Check the project before retrying."));
        };
        pending.set(id, (result) => {
          limit.removeEventListener("abort", cancel);
          pending.delete(id);
          resolve(result);
        });
        limit.addEventListener("abort", cancel, { once: true });
        wire(socket, frame);
      });
    },
    close() {
      closed = true;
      clearTimeout(timer);
      socket?.destroy();
    },
  };
}
