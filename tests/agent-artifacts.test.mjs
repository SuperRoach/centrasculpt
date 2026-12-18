import assert from "node:assert/strict";
import test from "node:test";
import { AgentArtifactJobs } from "../work/test-build/agent-artifacts.mjs";

const owner = () => ({ modellingRevision: "r1" });
const spec = (id, kind = "preview") => ({
  id,
  kind,
  revision: "r1",
  request: JSON.stringify({ id, kind }),
  requiresEditing: kind !== "preview",
});
const image = () => ({
  ok: true,
  revision: "r1",
  value: { width: 64, height: 64 },
  blob: new Blob(["preview"], { type: "image/png" }),
});
const wait = async (jobs) => {
  for (let i = 0; i < 100 && jobs.busy(); i++)
    await new Promise((resolve) => setTimeout(resolve, 1));
  assert.equal(jobs.busy(), false);
};

test("artifact jobs retain exact receipts, bound the image cache, and reject cross-project lookup and duplicate requests", async () => {
  const jobs = new AgentArtifactJobs(),
    editor = owner();
  let runs = 0;
  const run = async (_signal, progress) => {
    runs++;
    progress({ stage: "Evaluating", completed: 1, total: 2 });
    return image();
  };
  for (let i = 0; i < 9; i++) {
    const request = spec(`preview-${i}`);
    assert.equal(jobs.start(editor, request, run).state, "running");
    await wait(jobs);
    assert.equal(jobs.start(editor, request, run).state, "complete");
  }
  assert.equal(runs, 9);
  assert.equal(jobs.lookup(editor, "preview-0").blob, undefined);
  assert.equal(jobs.describe(jobs.lookup(editor, "preview-0")).state, "complete");
  assert.equal(jobs.describe(jobs.lookup(editor, "preview-8")).imageAvailable, true);
  assert.equal(jobs.lookup(owner(), "preview-8"), undefined);
  assert.throws(
    () => jobs.start(editor, { ...spec("preview-8"), request: "different" }, run),
    /different request/,
  );
  editor.modellingRevision = "r2";
  assert.equal(jobs.describe(jobs.lookup(editor, "preview-8")).current, false);
});

test("artifact cancellation and stale capture are terminal; a completed save or download remains authoritative", async () => {
  const jobs = new AgentArtifactJobs(),
    editor = owner();
  const pending = async (signal) =>
    new Promise((_resolve, reject) => {
      if (signal.aborted) reject(new Error("cancelled"));
      else signal.addEventListener("abort", () => reject(new Error("cancelled")), { once: true });
    });
  jobs.start(editor, spec("cancel"), pending);
  assert.throws(() => jobs.start(editor, spec("other"), async () => image()), /running/);
  const item = jobs.lookup(editor, "cancel");
  jobs.cancel(item);
  assert.equal(jobs.describe(item).cancellationRequested, true);
  await wait(jobs);
  assert.equal(item.state, "cancelled");
  assert.equal(item.result.error.code, "cancelled");
  jobs.start(editor, spec("stale"), async () => {
    editor.modellingRevision = "r2";
    return image();
  });
  await wait(jobs);
  assert.equal(jobs.lookup(editor, "stale").state, "failed");
  assert.equal(jobs.lookup(editor, "stale").result.error.code, "revision_conflict");
  editor.modellingRevision = "r1";
  jobs.start(editor, spec("export", "export"), async () => {
    jobs.cancelActive("late cancellation");
    return { ok: true, revision: "r1", value: { status: "download_requested", bytes: 32 } };
  });
  await wait(jobs);
  assert.equal(jobs.lookup(editor, "export").state, "complete");
  assert.equal(jobs.lookup(editor, "export").result.value.status, "download_requested");
});

test("artifact list retains compact terminal outcomes and exact retry keys after full reports age out", async () => {
  const jobs = new AgentArtifactJobs(),
    editor = owner();
  let runs = 0;
  const run = async () => ({
    ok: true,
    revision: "r1",
    value: {
      status: "download_requested",
      filename: "part.stl",
      bytes: ++runs,
      report: { samples: new Array(1000).fill(1) },
    },
  });
  for (let i = 0; i < 18; i++) {
    jobs.start(editor, spec(`export-${i}`, "export"), run);
    assert(jobs.list(editor).some((item) => item.id === `export-${i}` && item.state === "running"));
    await wait(jobs);
  }
  const first = jobs.describe(jobs.lookup(editor, "export-0"));
  assert.equal(first.compacted, true);
  assert.equal(first.result.value.report, undefined);
  assert.equal(first.result.value.filename, "part.stl");
  assert.deepEqual(jobs.start(editor, spec("export-0", "export"), run), first);
  assert.equal(runs, 18);
  assert.equal(jobs.list(owner()).length, 0);
  assert.equal(jobs.list(editor).length, 18);
});
