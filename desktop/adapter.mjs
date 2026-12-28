import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import pkg from "../package.json" with { type: "json" };
import {
  capabilityRegistry,
  commandTools,
  isWrite,
  schemaFingerprint,
  tools,
} from "../scripts/agent-schemas.mjs";
import { assistantLink } from "./runtime-ipc.mjs";

export async function runAdapter(label, { directory } = {}) {
  const link = assistantLink(label, directory);
  const server = new McpServer(
    { name: "pliant", title: "Pliant Connector", version: pkg.version },
    {
      instructions:
        "When asked to connect, call get_connection_status once so Pliant can detect this chat. Follow nextAction and wait for the user to confirm the project. Do not poll. For model tasks start with scene_summary for the current project, revision and editingMode. Use get_capabilities for feature discovery as needed. Each connection starts read-only. If an enclosure draft is open, let the user finish it first. In direct mode perform requested edits and verify the result without asking again. Use proposals only for requested review. In review mode wait for the user's decision in Pliant. On review_required, inspect scene_summary.actionReview.state. Only after approval retry the identical request once. For formal proposals use apply_approved_proposal after approval. Never retry an interrupted edit automatically. Use list_agent_jobs for running work. Save writes to the browser library. Export requests a download.",
    },
  );
  for (const [name, tool] of Object.entries(tools)) {
    server.registerTool(
      name,
      {
        description: tool.description,
        inputSchema: tool.schema,
        annotations: { readOnlyHint: !isWrite(name) && !/^(start|cancel)_/.test(name) },
      },
      async (args, extra) => {
        const result = await link.call(name, args, extra.signal);
        if (name === "get_connection_status" && !result.ok)
          result.value = { state: "disconnected", nextAction: result.error.message };
        if ((name === "get_connection_status" || name === "get_capabilities") && result.value) {
          Object.assign(result.value, {
            tools: Object.keys(tools),
            batchCommandTypes: Object.values(commandTools),
            featureAvailability: capabilityRegistry,
            adapter: { name: "pliant", buildVersion: pkg.version, protocol: 1, schemaFingerprint },
          });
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
