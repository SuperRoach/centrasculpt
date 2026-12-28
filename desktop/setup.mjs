export const labels = ["Codex", "Claude Desktop", "Other MCP"];
export const helperName = (platform) => (platform === "win32" ? "pliant-mcp.exe" : "pliant-mcp");

export function clientConfig(command, label) {
  if (!labels.includes(label)) throw new Error("Choose an assistant.");
  return JSON.stringify({ mcpServers: { pliant: { command, args: [label] } } }, null, 2);
}
