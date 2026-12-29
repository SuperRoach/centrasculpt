import { canRememberPairing, pairedBrowser, savePairing } from "./website-pairing";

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

export type CodexOffer = { tabId: string; offer: string; browserKey: string };

// An opted-in browser announces availability, not model data. Only an
// explicit Codex request can return a short-lived, tab-specific offer.
export function listenForCodex(
  project: () => { project: { id: string } },
  available: () => boolean,
  connect: (offer: CodexOffer) => void,
  forgotten: () => void,
) {
  const tabId = crypto.randomUUID();
  let pending = false;
  let next = 0;
  let suspended = false;
  const check = async () => {
    if (pending || suspended || Date.now() < next || !available()) return;
    const browserKey = pairedBrowser();
    if (!browserKey) return;
    pending = true;
    const owner = project();
    const projectId = owner.project.id;
    const current = () =>
      !suspended &&
      available() &&
      project() === owner &&
      owner.project.id === projectId &&
      pairedBrowser() === browserKey;
    try {
      const permission = await loopbackPermission();
      if (!current() || (permission && permission.state !== "granted")) return;
      const response = await fetch(connectorUrl + "/codex/ready", {
        method: "POST",
        cache: "no-store",
        credentials: "omit",
        redirect: "error",
        referrerPolicy: "origin",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + browserKey },
        body: JSON.stringify({ tabId, projectId }),
        signal: AbortSignal.timeout(3000),
      });
      if (response.status === 403 && current()) {
        if (savePairing()) forgotten();
        return;
      }
      if (!response.ok) return;
      const { offer } = await response.json();
      if (current() && typeof offer === "string" && /^[a-f0-9]{64}$/.test(offer))
        connect({ tabId, offer, browserKey });
    } catch {
      // Connector can be closed. Never open a dialog or retry an edit.
      next = Date.now() + 3000;
    } finally {
      pending = false;
    }
  };
  const timer = setInterval(() => void check(), 1000);
  window.addEventListener("pagehide", (event) => {
    suspended = true;
    if (!event.persisted) clearInterval(timer);
    const key = pairedBrowser();
    if (!key) return;
    void fetch(connectorUrl + "/codex/leave", {
      method: "POST",
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "origin",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
      body: JSON.stringify({ tabId, projectId: project().project.id }),
      keepalive: true,
    }).catch(() => {});
  });
  window.addEventListener("pageshow", () => {
    suspended = false;
  });
  void check();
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
  invitation?: CodexOffer,
): Promise<{ token: string; assistant: string; browserKey?: string }> {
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
  const details = {
    project,
    projectId,
    version: __APP_VERSION__,
    protocol: 1,
    schema: __CONNECTOR_SCHEMA__,
  };
  if (invitation && browser) {
    const state = await contact(
      "/codex/connect",
      {
        ...details,
        tabId: invitation.tabId,
        offer: invitation.offer,
      },
      invitation.browserKey,
    );
    if (state.assistant !== "Codex" || !/^[a-f0-9]{64}$/.test(state.token))
      throw new Error("Check the chat and project in Pliant Connector.");
    return { token: state.token, assistant: "Codex" };
  }
  const pair = await contact("/pair", {
    ...details,
    rememberCodex: !!browser && canRememberPairing(),
    // Older connectors ignore this hint and show the original six digits.
    codeDigits: 3,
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
      return {
        token: state.token,
        assistant: state.assistant,
        browserKey: browser && state.assistant === "Codex" ? state.browserKey : undefined,
      };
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
