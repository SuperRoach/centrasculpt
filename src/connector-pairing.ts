// Intentionally fixed. Changing the editor origin would hide its IndexedDB library.
export const connectorUrl = "http://127.0.0.1:43126/mcp";

// The connector runs on this device, not on a LAN address. Browsers without
// the granular permission still support a user-initiated connection attempt.
export async function loopbackPermission(): Promise<PermissionStatus | undefined> {
  try {
    return await navigator.permissions.query({ name: "loopback-network" as PermissionName });
  } catch {
    return undefined;
  }
}

export class LocalAccessDenied extends Error {
  constructor() {
    super(
      "In this site’s browser settings, allow access to apps and services on this device, then choose Retry. Or open the local editor in Pliant Connector.",
    );
  }
}

function waitForDecision(permission: PermissionStatus, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const changed = () => {
      if (!signal.aborted && permission.state === "prompt") return;
      permission.removeEventListener("change", changed);
      signal.removeEventListener("abort", changed);
      if (signal.aborted) reject(signal.reason);
      else if (permission.state === "granted") resolve();
      else reject(new LocalAccessDenied());
    };
    permission.addEventListener("change", changed);
    signal.addEventListener("abort", changed);
    // The grant may have arrived between the failed fetch and subscription.
    changed();
  });
}

// Only retry the initial handshake, never a returned HTTP response, ticket
// poll, approval or model operation. Let an in-flight request finish first.
export async function requestPairing(
  send: () => Promise<Response>,
  permission: PermissionStatus | undefined,
  signal: AbortSignal,
  onWait: () => void,
  onRetry: () => void,
) {
  signal.throwIfAborted();
  if (permission?.state === "denied") throw new LocalAccessDenied();
  if (permission?.state !== "prompt") return send();
  try {
    return await send();
  } catch (error) {
    signal.throwIfAborted();
    if (
      !(
        error instanceof TypeError ||
        (error instanceof DOMException && error.name === "TimeoutError")
      )
    )
      throw error;
    if (permission.state === "prompt") onWait();
    await waitForDecision(permission, signal);
    signal.throwIfAborted();
    onRetry();
    return send();
  }
}

export async function pairEditor(
  project: string,
  projectId: string,
  showCode: (code: string) => void,
  signal: AbortSignal,
  browser?: {
    permission?: PermissionStatus;
    onWait: () => void;
    onRetry: () => void;
  },
): Promise<{ token: string; assistant: string }> {
  const contact = async (route: string, data: object, token?: string) => {
    let response: Response;
    try {
      const timeout = token ? 5000 : browser && !browser.permission ? 120000 : 30000;
      const send = () =>
        fetch(connectorUrl + route, {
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
          signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]),
        });
      response =
        route === "/pair" && browser
          ? await requestPairing(send, browser.permission, signal, browser.onWait, browser.onRetry)
          : await send();
    } catch (error) {
      if (signal.aborted) throw new Error("Connection cancelled.");
      if (error instanceof LocalAccessDenied) throw error;
      if (browser?.permission?.state === "denied") throw new LocalAccessDenied();
      if (browser?.permission?.state === "granted")
        throw new Error(
          "Browser access is allowed. Open Pliant Connector on this computer, then choose Retry.",
        );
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
    // Older connectors ignore this hint and show the original six digits.
    codeDigits: 3,
    schema: __CONNECTOR_SCHEMA__,
  });
  if (
    typeof pair.code !== "string" ||
    !/^(?:\d{3}|\d{6})$/.test(pair.code) ||
    typeof pair.ticket !== "string" ||
    !/^[a-f0-9]{64}$/.test(pair.ticket)
  )
    throw new Error("Check your Pliant Connector version.");
  showCode(pair.code);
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
