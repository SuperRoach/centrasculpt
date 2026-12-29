import { createHash, randomUUID } from "node:crypto";
import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { secret } from "./runtime-ipc.mjs";

// Only the browser retains its random pairing key. This record recognises a
// website browser, never an editor session, a chat, a project or an edit grant.
export function rememberedCodex(directory, website) {
  const file = join(directory, "codex-browser.json");
  const digest = (key) =>
    createHash("sha256")
      .update(website + "\n" + key)
      .digest("hex");
  let browser;
  try {
    const record = JSON.parse(readFileSync(file, "utf8"));
    if (record.website === website && /^[a-f0-9]{64}$/.test(record.digest)) browser = record.digest;
  } catch {
    // A missing or invalid preference leaves manual pairing available.
  }
  const tabs = new Map();
  let request;
  function clear() {
    request = undefined;
    tabs.clear();
    browser = undefined;
  }
  function remember() {
    const key = secret();
    const value = digest(key);
    const tmp = file + "." + randomUUID();
    try {
      writeFileSync(tmp, JSON.stringify({ website, digest: value }), { mode: 0o600, flag: "wx" });
      renameSync(tmp, file);
    } finally {
      rmSync(tmp, { force: true });
    }
    clear();
    browser = value;
    return key;
  }
  function forget() {
    clear();
    rmSync(file, { force: true });
  }
  function trusted(auth) {
    return !!browser && /^Bearer [a-f0-9]{64}$/.test(auth) && digest(auth.slice(7)) === browser;
  }
  function prune() {
    for (const [id, tab] of tabs) if (Date.now() >= tab.until) tabs.delete(id);
  }
  function start(id, signal) {
    prune();
    if (!valid(request)) cancel();
    if (!browser || request || signal.aborted) return;
    const now = Date.now();
    request = {
      id,
      signal,
      after: now + 1500,
      until: now + 9000,
      previous: new Map(tabs),
      offer: secret(),
    };
    return request;
  }
  const valid = (attempt) =>
    !!attempt && request === attempt && !attempt.signal.aborted && Date.now() < attempt.until;
  function cancel() {
    request = undefined;
  }
  function leave(tabId) {
    tabs.delete(tabId);
    if (request?.target?.tabId === tabId) cancel();
  }
  function ready(tabId, projectId) {
    prune();
    if (!tabs.has(tabId) && tabs.size >= 16) {
      cancel();
      return {};
    }
    const tab = { tabId, projectId, until: Date.now() + 4600 };
    tabs.set(tabId, tab);
    if (!valid(request)) return {};
    // A reload may lose the previous page's leave message. Wait for stale
    // leases to expire, but two tabs responding to this request cancel it.
    request.target ??= tab;
    const previous = request.previous.get(tabId);
    if (
      (previous && previous.projectId !== projectId) ||
      request.target.tabId !== tabId ||
      request.target.projectId !== projectId
    ) {
      cancel();
      return {};
    }
    return tabs.size === 1 && Date.now() >= request.after ? { offer: request.offer } : {};
  }
  function claim({ tabId, projectId, offer }) {
    prune();
    if (
      valid(request) &&
      Date.now() >= request.after &&
      tabs.size === 1 &&
      tabs.has(tabId) &&
      request.target?.tabId === tabId &&
      request.target.projectId === projectId &&
      request.offer === offer &&
      !request.claimed
    ) {
      request.claimed = true;
      return request;
    }
  }
  return {
    enabled: () => !!browser,
    remember,
    forget,
    trusted,
    start,
    valid,
    cancel,
    ready,
    leave,
    claim,
  };
}
