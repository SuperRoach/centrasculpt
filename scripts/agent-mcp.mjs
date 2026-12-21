import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { checkout, discover, negotiate, protocols, sessionInfo } from "./agent-discovery.mjs";
import {
  capabilityRegistry,
  commandTools,
  hasImage,
  schemaFingerprint,
  tools,
} from "./agent-schemas.mjs";
import { readSession } from "./agent-session.mjs";

const sessionPath = process.argv[2];
const profile = process.env.CENTRA_AGENT_PROFILE === "1";
let lastSession, pinned;
const agentClient = randomUUID();
const { version: buildVersion } = JSON.parse(
  await readFile(fileURLToPath(new URL("../package.json", import.meta.url)), "utf8"),
);
const post = async (path, body, signal, session = lastSession) => {
  if (!session) return;
  lastSession = session;
  const response = await fetch(`${session.url}${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${session.token}`,
      Origin: session.origin,
      "Content-Type": "application/json",
      "X-Centra-Agent-Client": agentClient,
    },
    body: JSON.stringify(body),
    redirect: "error",
    signal,
  });
  return { response, session };
};
// Preserve the adapter ID for existing client configurations.
const serverInfo = { name: "centra-sculpt-local", title: "Pliant", version: buildVersion };
const server = new McpServer(serverInfo, {
  instructions:
    "Start with get_connection_status, get_capabilities and scene_summary. If enclosurePreview.pending, let the user finish the desktop draft before model edits. When editing is enabled, create_enclosure accepts a complete recipe and features in one Undo. Use capture_enclosure_preview with parameters and features for independent preview, or choose propose_enclosure for requested human review or when reviewRequired is true; an actual proposal requires separate browser approval. Use transactionId, waitForApply:false and get_transaction for long modelling operations; list_agent_jobs discovers active/recent transactions, proposals, diagnostics and artifacts, even while busy. Update enclosure dimensions and multiple features in one update_enclosure; after moving component references, refit_component_features recalculates all their linked attachments in one Undo. For long previews, native saves and exports use start_preview_job, start_save_job or start_export_job and poll get_artifact_job. After applying, inspect_enclosure and capture the committed baseId and lidId at the new revision. Use inspect_parts for fit. set_enclosure_preview_mode only changes an existing desktop view.",
});
for (const [name, tool] of Object.entries(tools)) {
  server.registerTool(
    name,
    { description: tool.description, inputSchema: tool.schema },
    async (args, extra) => {
      const started = profile ? performance.now() : 0;
      let responseHeaders = started;
      let result;
      const status = name === "get_connection_status";
      const instances = status ? await discover(sessionPath) : [];
      let session, protocol;
      try {
        if (status && args.selectSessionId !== undefined) {
          if (sessionPath)
            throw new Error(
              "This adapter uses a fixed session file. Start an unpinned adapter to select another editor.",
            );
          if (args.selectSessionId === "default") pinned = undefined;
          else {
            const target = instances.find((x) => x.info.sessionId === args.selectSessionId);
            if (!target) throw new Error("Unknown editor session. Choose a listed session ID.");
            pinned = target;
          }
        }
        const selected = pinned;
        session = await readSession(selected?.path ?? sessionPath);
        if (selected && selected.info.sessionId !== session.sessionId)
          throw new Error("Selected editor restarted. Select its new session ID.");
        protocol = negotiate(session);
        const signal = AbortSignal.any([extra.signal, AbortSignal.timeout(15000)]);
        const { response } = await post(
          status ? "/status" : "/call",
          { name, args, protocol: protocol ?? undefined },
          signal,
          session,
        );
        if (profile) responseHeaders = performance.now();
        if (hasImage(name)) {
          const reader = response.body.getReader();
          const chunks = [];
          let bytes = 0;
          try {
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              bytes += value.byteLength;
              if (bytes > 786432) {
                await reader.cancel();
                throw new Error("Preview response exceeds 768 KiB.");
              }
              chunks.push(Buffer.from(value));
            }
            result = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          } finally {
            reader.releaseLock();
          }
        } else result = await response.json();
        if (
          status &&
          response.status === 404 &&
          result.error?.message === "Unknown endpoint." &&
          protocol === null
        ) {
          // A pre-status bridge supports /call. Probe once with a read, never replay edits.
          const probe = await post("/call", { name: "scene_summary", args: {} }, signal, session);
          const legacy = await probe.response.json();
          const reason = legacy.error?.message ?? "";
          const state = legacy.ok
            ? "connected"
            : reason.includes("Approve connection")
              ? "approval_required"
              : reason.includes("reconnecting")
                ? "reconnecting"
                : reason.includes("busy")
                  ? "busy"
                  : null;
          result = state
            ? {
                ok: true,
                value: {
                  state,
                  legacy: true,
                  busy: state === "busy",
                  nextAction:
                    "Legacy bridge lacks /status. " +
                    (state === "approval_required" ? "Approve connection in the editor. " : "") +
                    "Restart dev:agent from the adapter checkout for full diagnostics.",
                },
              }
            : legacy;
        }
        if (["get_capabilities", "get_connection_status"].includes(name) && result.ok) {
          Object.assign(result.value, {
            tools: Object.keys(tools),
            batchCommandTypes: Object.values(commandTools),
            featureAvailability: capabilityRegistry,
            adapter: {
              ...serverInfo,
              checkout,
              protocols,
              protocol,
              bridge: sessionInfo(session),
              buildVersion: session.buildVersion ?? buildVersion,
              sessionId: session.sessionId ?? "unknown",
              schemaFingerprint,
              bridgeSchemaFingerprint: session.schemaFingerprint ?? null,
              schemaMatch:
                session.schemaFingerprint === undefined
                  ? null
                  : session.schemaFingerprint === schemaFingerprint,
              reconnect:
                "The adapter reads the active session on every call. A new dev:agent session requires browser approval; closing or restarting one adapter preserves the same approved editor grant. Compare schema fingerprints with the bridge and fresh tools/list. If mismatched, restart the stale adapter or dev:agent; if the client omits a listed tool, refresh its MCP catalog.",
            },
          });
        }
      } catch (error) {
        const message =
          error.code === "ENOENT"
            ? pinned
              ? "Pinned session stopped. Select a listed session or default."
              : "No session file. Start dev:agent in the adapter checkout."
            : error.name === "TimeoutError"
              ? "Bridge request timed out. Inspect jobs before retrying."
              : error.message === "fetch failed"
                ? "Bridge unreachable. Check the selected editor process and restart dev:agent if needed."
                : error instanceof SyntaxError
                  ? "Invalid bridge or discovery response. Check the checkout and restart dev:agent."
                  : error.message;
        result = {
          ok: false,
          error: {
            code: "disconnected",
            message,
          },
        };
      }
      if (name === "get_connection_status" && !result.ok) {
        result.value = {
          state: "disconnected",
          tools: Object.keys(tools),
          schemaFingerprint,
          nextAction: result.error.message,
        };
      }
      if (status) {
        const mismatch =
          session?.schemaFingerprint && session.schemaFingerprint !== schemaFingerprint;
        Object.assign(result.value, {
          instances: instances.map((x) => x.info),
          pinnedSessionId: pinned?.info.sessionId ?? null,
          adapterCheckout: checkout,
          ...(session ? { bridge: sessionInfo(session) } : {}),
          ...(mismatch
            ? {
                warning:
                  "Different tool schemas. Restart MCP and dev:agent from the same checkout, then refresh the client tool catalog.",
              }
            : {}),
        });
      }
      const image = result.image;
      delete result.image;
      const serializing = profile ? performance.now() : 0;
      const text = JSON.stringify(result);
      if (profile) {
        console.error(
          `[centra-agent-profile] ${JSON.stringify({
            name,
            bridgeMs: responseHeaders - started,
            parseMs: serializing - responseHeaders,
            textSerializationMs: performance.now() - serializing,
            textBytes: Buffer.byteLength(text),
          })}`,
        );
      }
      return {
        content: [
          { type: "text", text },
          ...(result.ok && image ? [{ type: "image", ...image }] : []),
        ],
        structuredContent: result,
        isError: !result.ok,
      };
    },
  );
}
let closing = false;
async function close() {
  if (closing) return;
  closing = true;
  try {
    await post("/disconnect", {}, AbortSignal.timeout(1000));
  } catch {}
  await server.close();
}
process.once("SIGINT", () => {
  void close().finally(() => process.exit(0));
});
process.once("SIGTERM", () => {
  void close().finally(() => process.exit(0));
});
process.stdin.once("end", () => {
  void close();
});
await server.connect(new StdioServerTransport());
