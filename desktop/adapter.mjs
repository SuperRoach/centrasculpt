import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import pkg from "../package.json" with { type: "json" };
import {
  capabilityRegistry,
  commandTools,
  isWrite,
  schemaFingerprint,
  tools,
} from "../scripts/agent-schemas.mjs";
import { assistantLink } from "./runtime-ipc.mjs";

// This control terminates in the Connector. It never reaches the editor or
// changes the shared tool fingerprint used by earlier editors and helpers.
const connect = {
  schema: z.strictObject({}),
  description:
    "Only when the user explicitly asks this Codex chat to connect to Pliant, call this once. A remembered pairing can open the website project with its saved editing mode. For a status check use get_connection_status instead. Never poll or retry this action automatically.",
};

// The packaged stdio server embeds this profile at build time. Keep its
// discovery, approval hints and status metadata identical to the dev adapter.
export function adapterProfile(label) {
  const codex = label === "Codex";
  const catalog = codex ? { ...tools, connect_to_pliant: connect } : tools;
  const pairing = codex
    ? "When the user explicitly asks to connect to Pliant, call connect_to_pliant once. Never call it for discovery, status checks or model tasks. Never retry it automatically. Check the returned state and follow nextAction. A remembered pairing may restore editing after the initial read-only connection."
    : "When asked to connect, call get_connection_status once so Pliant can detect this chat. Follow nextAction and wait for the user to confirm the project. Each connection starts read-only.";
  return {
    catalog,
    server: { name: "pliant", title: "Pliant Connector", version: pkg.version },
    metadata: {
      tools: Object.keys(catalog),
      batchCommandTypes: Object.values(commandTools),
      featureAvailability: capabilityRegistry,
      adapter: { name: "pliant", buildVersion: pkg.version, protocol: 1, schemaFingerprint },
    },
    instructions:
      pairing +
      " Do not poll. For model tasks start with scene_summary for the current project, revision and editingMode. Use get_capabilities for feature discovery as needed. If an enclosure draft is open, let the user finish it first. In direct mode perform requested edits and verify the result without asking again. Use proposals only for requested review. In review mode wait for the user's decision in Pliant. On review_required, inspect scene_summary.actionReview.state. Only after approval retry the identical request once. For formal proposals use apply_approved_proposal after approval. Never retry an interrupted edit automatically. Use list_agent_jobs for running work. Save writes to the browser library. Export requests a download.",
  };
}

export function annotations(name) {
  return { readOnlyHint: !isWrite(name) && !/^(start|cancel)_/.test(name) };
}

export async function runAdapter(label, { directory } = {}) {
  const link = assistantLink(label, directory);
  const profile = adapterProfile(label);
  const { catalog, instructions } = profile;
  const server = new McpServer(profile.server, { instructions });
  for (const [name, tool] of Object.entries(catalog)) {
    server.registerTool(
      name,
      {
        description: tool.description,
        inputSchema: tool.schema,
        annotations: annotations(name),
      },
      async (args, extra) => {
        const result = await link.call(name, args, extra.signal);
        const status = name === "get_connection_status" || name === "connect_to_pliant";
        if (status && !result.ok)
          result.value = { state: "disconnected", nextAction: result.error.message };
        if ((status || name === "get_capabilities") && result.value) {
          Object.assign(result.value, profile.metadata);
        }
        const { image, ...response } = result;
        return {
          content: [
            { type: "text", text: JSON.stringify(response) },
            ...(image && response.ok ? [{ type: "image", ...image }] : []),
          ],
          structuredContent: response,
          isError: !response.ok,
        };
      },
    );
  }
  const close = () => {
    link.close();
    void server.close();
  };
  process.stdin.once("end", close);
  process.once("SIGINT", close);
  process.once("SIGTERM", close);
  await server.connect(new StdioServerTransport());
}
