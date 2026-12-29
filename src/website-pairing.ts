// A device-local preference for one browser profile on the website. Never
// write a session token, project reference, or assistant ID to storage.
export const codexPairingKey = "pliant.website.codex.browser.v1";
export function pairedBrowser() {
  try {
    const key = localStorage.getItem(codexPairingKey);
    return key && /^[a-f0-9]{64}$/.test(key) ? key : undefined;
  } catch {
    return undefined;
  }
}
export function canRememberPairing() {
  try {
    return window.self === window.top && location.protocol === "https:" && !!window.localStorage;
  } catch {
    return false;
  }
}
export function savePairing(key?: string) {
  try {
    if (key === undefined) localStorage.removeItem(codexPairingKey);
    else if (/^[a-f0-9]{64}$/.test(key)) localStorage.setItem(codexPairingKey, key);
    else return false;
    return pairedBrowser() === key;
  } catch {
    return false;
  }
}
