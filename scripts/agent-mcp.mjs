import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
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
let lastSession;
const agentClient = randomUUID();
const { version: buildVersion } = JSON.parse(
  await readFile(fileURLToPath(new URL("../package.json", import.meta.url)), "utf8"),
);
const post = async (path, body, signal) => {
  const session = path === "/disconnect" ? lastSession : await readSession(sessionPath);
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
    signal,
  });
  return { response, session };
};
const server = new McpServer(
  { name: "centra-sculpt-local", version: buildVersion },
  {
    instructions:
      "Start with get_connection_status, get_capabilities and scene_summary. If enclosurePreview.pending, let the user finish the desktop draft before model edits. When editing is enabled, create_enclosure accepts a complete recipe and features in one Undo. Use capture_enclosure_preview with parameters and features for independent preview, or choose propose_enclosure for requested human review or when reviewRequired is true; an actual proposal requires separate browser approval. Use transactionId, waitForApply:false and get_transaction for long modelling operations; list_agent_jobs discovers active/recent transactions, proposals, diagnostics and artifacts, even while busy. Update enclosure dimensions and multiple features in one update_enclosure; after moving component references, refit_component_features recalculates all their linked attachments in one Undo. For long previews, native saves and exports use start_preview_job, start_save_job or start_export_job and poll get_artifact_job. After applying, inspect_enclosure and capture the committed baseId and lidId at the new revision. Use inspect_parts for fit. set_enclosure_preview_mode only changes an existing desktop view.",
  },
);
for (const [name, tool] of Object.entries(tools)) {
  server.registerTool(
    name,
    { description: tool.description, inputSchema: tool.schema },
    async (args, extra) => {
      const started = profile ? performance.now() : 0;
      let responseHeaders = started;
      let result;
      try {
        const posted = await post(
          name === "get_connection_status" ? "/status" : "/call",
          { name, args },
          AbortSignal.any([extra.signal, AbortSignal.timeout(15000)]),
        );
        if (!posted) throw new Error("No local session");
        const { response, session } = posted;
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
        if (["get_capabilities", "get_connection_status"].includes(name) && result.ok) {
          Object.assign(result.value, {
            tools: Object.keys(tools),
            batchCommandTypes: Object.values(commandTools),
            featureAvailability: capabilityRegistry,
            adapter: {
              name: "centra-sculpt-local",
              version: buildVersion,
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
      } catch {
        result = {
          ok: false,
          error: {
            code: "disconnected",
            message:
              "Local bridge unavailable or request interrupted. Check get_connection_status, start dev:agent if missing, and retry after the editor reconnects. Approve only if a new session requires it. For a transactionId use get_transaction; for a proposalId use get_proposal. Use list_agent_jobs if you lost a receipt ID; inspect the scene if no receipt exists.",
          },
        };
      }
      if (name === "get_connection_status" && !result.ok) {
        result.value = {
          state: "disconnected",
          tools: Object.keys(tools),
          schemaFingerprint,
          nextAction: "Start dev:agent at the matching editor origin and retry.",
        };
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
