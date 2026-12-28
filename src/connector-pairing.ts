// Intentionally fixed. Changing the editor origin would hide its IndexedDB library.
export const connectorUrl = "http://127.0.0.1:43126/mcp";

export async function pairEditor(
  project: string,
  projectId: string,
  setStatus: (text: string) => void,
  signal: AbortSignal,
): Promise<{ token: string; assistant: string }> {
  const contact = async (route: string, data: object, token?: string) => {
    let response: Response;
    try {
      response = await fetch(connectorUrl + route, {
        method: "POST",
        body: JSON.stringify(data),
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: "Bearer " + token } : {}),
        },
        redirect: "error",
        credentials: "omit",
        cache: "no-store",
        referrerPolicy: "origin",
        signal: AbortSignal.any([signal, AbortSignal.timeout(token ? 5000 : 30000)]),
      });
    } catch {
      if (signal.aborted) throw new Error("Connection cancelled.");
      throw new Error(
        "Open Pliant Connector on this computer and allow local access, then try again. You can keep editing here or use the bundled editor.",
      );
    }
    const result = await response.json().catch(() => null);
    if (!response.ok || !result) {
      throw new Error(result?.error?.message ?? "Check Pliant Connector and try connecting again.");
    }
    return result;
  };
  const pair = await contact("/pair", {
    project,
    projectId,
    version: __APP_VERSION__,
    protocol: 1,
    schema: __CONNECTOR_SCHEMA__,
  });
  if (!/^\d{6}$/.test(pair.code) || !/^[a-f0-9]{64}$/.test(pair.ticket))
    throw new Error("Check your Pliant Connector version.");
  setStatus(`Match ${pair.code} in Pliant Connector`);
  let received = false;
  try {
    for (let i = 0; i < 180; i++) {
      await new Promise((resolve) => setTimeout(resolve, 650));
      const state = await contact("/pair/status", {}, pair.ticket);
      if (state.pending) continue;
      if (typeof state.assistant !== "string" || !/^[a-f0-9]{64}$/.test(state.token)) break;
      received = true;
      return { token: state.token, assistant: state.assistant };
    }
    throw new Error("Pairing expired. Connect again to get a new code.");
  } finally {
    if (!received)
      void fetch(connectorUrl + "/pair/cancel", {
        method: "POST",
        headers: { Authorization: "Bearer " + pair.ticket, "Content-Type": "application/json" },
        body: "{}",
        credentials: "omit",
        referrerPolicy: "origin",
        redirect: "error",
        signal: AbortSignal.timeout(1500),
      }).catch(() => {});
  }
}
