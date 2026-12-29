// Compile the stdio driver separately so test controls never ship with the app.
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { schemaFingerprint } from "../scripts/agent-schemas.mjs";
import pkg from "./package.json" with { type: "json" };

export async function startNativeTest({ home, helper, editor, website = "", port = 0 }) {
  const binary = join(home, process.platform === "win32" ? "test-connector.exe" : "test-connector");
  execFileSync("go", ["build", "-mod=readonly", "-tags=smoketest", "-o", binary, "."], {
    cwd: join(import.meta.dirname, "app"),
    stdio: "inherit",
    env: { ...process.env, GOWORK: "off", GOFLAGS: "" },
  });
  const cfg = {
    Dir: join(home, ".pliant-connector"),
    Website: website,
    Editor: editor,
    Version: pkg.version,
    Port: port,
    Fingerprint: schemaFingerprint,
  };
  const proc = spawn(binary, [JSON.stringify(cfg), helper], {
    stdio: ["pipe", "pipe", "inherit"],
    env: { ...process.env, HOME: home, USERPROFILE: home, CODEX_HOME: home },
  });
  const closed = once(proc, "close");
  let serial = 0,
    notify = () => {};
  const pending = new Map();
  const ready = Promise.withResolvers();
  const lines = createInterface({ input: proc.stdout });
  lines.on("line", (line) => {
    const { id, url, error, value } = JSON.parse(line);

    if (!id) {
      ready.resolve(url);
      notify();
      return;
    }
    const rpc = pending.get(id);
    pending.delete(id);
    if (error) rpc.reject(new Error(error));
    else rpc.resolve(value);
  });
  function stop() {
    const error = new Error("Native test service closed.");
    ready.reject(error);
    for (const rpc of pending.values()) rpc.reject(error);
  }
  closed.then(stop, stop);
  function invoke(method, ...args) {
    const rpc = Promise.withResolvers();
    pending.set(++serial, rpc);
    proc.stdin.write(JSON.stringify({ id: serial, method, args }) + "\n");
    return rpc.promise;
  }
  return {
    url: await ready.promise,
    invoke,
    snapshot: () => invoke("Read"),
    observe: (fn) => {
      notify = fn;
    },
    approve: (assistant, tab, key, remember) =>
      invoke("Approve", assistant, tab, key ?? "", !!remember),
    disconnect: (cancel) => invoke("Disconnect", !!cancel),
    forgetCodex: () => invoke("ForgetCodex"),
    close: async () => {
      notify = () => {};
      proc.stdin.end();
      await closed;
    },
  };
}
