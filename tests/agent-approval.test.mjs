import assert from "node:assert/strict";
import test from "node:test";
import { indexedDB } from "fake-indexeddb";
import { isWrite, tools, validateCall } from "../scripts/agent-schemas.mjs";
import { createHeadlessEditor } from "../scripts/headless-enclosure.mjs";
import { AgentProposals, agentExecutor } from "../work/test-build/agent-access.mjs";
import { AgentActionReview, actionKind } from "../work/test-build/agent-approval.mjs";
import { AgentArtifactJobs } from "../work/test-build/agent-artifacts.mjs";
import { saveSculptProject } from "../work/test-build/project.mjs";
import { ProjectBrowser } from "../work/test-build/project-browser.mjs";
import { ProjectLibrary } from "../work/test-build/project-library.mjs";

function job(name, args) {
  return {
    ...validateCall({ name, args }),
    id: crypto.randomUUID(),
    deadline: Date.now() + 10000,
    write: isWrite(name),
  };
}
const makeScope = (owner) => ({ owner, libraryKey: "saved:1", projectName: "Case" });
const signal = () => new AbortController().signal;

test("the installed browser rejects unknown actions and independently classifies every MCP tool", () => {
  const gate = new AgentActionReview();
  const context = makeScope({
    modellingRevision: "r1",
    project: { id: "A" },
    historyStep: () => "edited case",
  });
  for (const name of Object.keys(tools)) {
    const args = { expectedRevision: "r1", dryRun: false };
    const kind = actionKind(name, args);
    assert.notEqual(kind, "unknown", name);
    assert.equal(kind === "read", !isWrite(name), name);
    const request = { name, args, write: isWrite(name) };
    assert.equal(
      gate.authorize({ ...request, write: !request.write }, context, "direct").code,
      "unsupported",
      name,
    );
    if (kind === "read") assert.equal(gate.authorize(request, context, "read-only"), "allow", name);
    else
      assert.equal(gate.authorize(request, context, "read-only").code, "permission_denied", name);
    assert.equal(gate.authorize(request, context, "direct"), "allow", name);
    if (kind === "action") {
      assert.equal(gate.authorize(request, context, "review").code, "review_required", name);
      assert.equal(gate.approve(context), true);
      assert.equal(gate.authorize(request, context, "review"), "reviewed", name);
      assert.equal(gate.status(), null, name);
    }
  }
  assert.equal(
    gate.authorize({ name: "new_command", args: {}, write: false }, context, "direct").code,
    "unsupported",
  );
  assert.equal(actionKind("update_primitive", { dryRun: true }), "action");
  assert.equal(actionKind("update_enclosure", { dryRun: true }), "preview");
});

test("the review distinguishes the requested inside width from the outside case width", () => {
  const context = makeScope({ modellingRevision: "r1", project: { id: "case" } });
  const gate = new AgentActionReview();
  const parameters = { innerWidthMm: 96, wallThicknessMm: 2 };
  const request = {
    name: "update_enclosure",
    args: { expectedRevision: "r1", parameters },
    write: true,
  };
  assert.equal(gate.authorize(request, context, "review").code, "review_required");
  assert.match(gate.current.description, /inside width 96 mm · outside width 100 mm/);
  assert.deepEqual(JSON.parse(gate.current.request).args.parameters, parameters);
});

test("review approves the exact 80 to 100 mm request once and covers Undo and Redo", async () => {
  const { layers, api } = createHeadlessEditor();
  const gate = new AgentActionReview();
  const context = makeScope(layers);
  let mode = "direct";
  const run = agentExecutor(
    layers,
    () => mode !== "read-only",
    () => false,
    () => {},
    undefined,
    undefined,
    () => mode === "review",
  );
  const dispatch = async (request) => {
    const decision = gate.authorize(request, context, mode, run.hasTransaction(layers, request));
    return typeof decision === "string"
      ? run(request, signal(), decision === "reviewed")
      : { ok: false, error: decision };
  };
  try {
    const source = { kind: "box", width: 80, height: 20, depth: 30 };
    const made = await dispatch(
      job("create_primitive", { unit: "mm", source, expectedRevision: api.revision }),
    );
    assert.equal(made.ok, true);
    const id = made.value.results[0].id;
    const width = () => api.objectMetadata(id).dimensionsMM[0];
    const before = layers.undoCount;
    const next = job("update_primitive", {
      unit: "mm",
      source: { ...source, width: 100 },
      id,
      expectedRevision: api.revision,
      transactionId: "resize80",
    });
    mode = "read-only";
    assert.equal((await dispatch(next)).error.code, "permission_denied");
    mode = "review";
    assert.equal((await dispatch(next)).error.code, "review_required");
    assert.equal(gate.status().state, "awaiting approval");
    assert.match(gate.current.description, /100 mm/);
    assert.equal(width(), 80);
    assert.equal(gate.approve(context), true);
    const changed = structuredClone(next);
    changed.args.source.width = 101;
    assert.equal((await dispatch(changed)).error.code, "review_conflict");
    assert.equal(width(), 80);
    assert.equal((await dispatch(next)).ok, true);
    assert.equal(width(), 100);
    assert.equal((await dispatch(next)).ok, true);
    assert.equal((await dispatch(changed)).error.code, "invalid_input");
    assert.equal(layers.undoCount, before + 1);
    assert.equal(gate.current, undefined);
    for (const name of ["undo", "redo"]) {
      const request = job(name, { expectedRevision: api.revision });
      assert.equal((await dispatch(request)).error.code, "review_required");
      assert.match(gate.current.description, /shared history/);
      assert.equal(gate.approve(context), true);
      assert.equal((await dispatch(request)).ok, true);
      assert.equal(width(), name === "undo" ? 80 : 100);
      assert.equal((await dispatch(request)).error.code, "revision_conflict");
    }
    run.clearGrant();
    assert.equal(run.hasTransaction(layers, next), false);
    assert.equal(
      (await dispatch(job("get_transaction", { transactionId: "resize80" }))).value.status,
      "unknown",
    );
    mode = "direct";
    assert.equal((await dispatch(job("undo", { expectedRevision: api.revision }))).ok, true);
    assert.equal(width(), 80);
  } finally {
    layers.dispose();
  }
});

test("file approvals bind the name, destination, grant, project, revision and expiry", () => {
  const owner = { modellingRevision: "r", project: { id: "A" } };
  const context = makeScope(owner);
  const gate = new AgentActionReview();
  const request = job("start_save_job", {
    name: "Wider case",
    jobId: "name-change",
    expectedRevision: "r",
  });
  const other = job("start_save_job", { ...request.args, name: "Different" });
  for (const update of [
    () => gate.clear(),
    () => gate.refresh({ ...context, owner: { ...owner } }),
    () => gate.refresh({ ...context, projectName: "Renamed manually" }),
    () => gate.refresh({ ...context, libraryKey: "saved:2" }),
    () => {
      owner.modellingRevision = "r2";
      gate.refresh(context);
      owner.modellingRevision = "r";
    },
    () => {
      gate.current.expires = 0;
      gate.refresh(context);
    },
    () => gate.authorize(job("scene_summary", {}), context, "read-only"),
  ]) {
    assert.equal(gate.authorize(request, context, "review").code, "review_required");
    assert.match(gate.current.description, /Project Library.*Wider case.*linked .form/);
    assert.equal(gate.approve(context), true);
    assert.equal(gate.authorize(other, context, "review").code, "review_conflict");
    update();
    assert.equal(gate.status(), null);
    assert.equal(gate.approve(context), false);
  }
  const exportJob = job("start_export_job", {
    expectedRevision: "r",
    format: "stl",
    partId: "lid",
    jobId: "lid-file",
  });
  assert.equal(gate.authorize(exportJob, context, "review").code, "review_required");
  assert.match(gate.current.description, /STL download.*lid/);
});

test("new grants cannot read prior proposals, jobs or images even in the same project", async () => {
  const { layers, api } = createHeadlessEditor();
  const proposals = new AgentProposals();
  const run = agentExecutor(
    layers,
    () => true,
    () => false,
    () => {},
    proposals,
  );
  const jobs = new AgentArtifactJobs();
  try {
    const staged = await run(
      job("propose_changes", {
        expectedRevision: api.revision,
        title: "New case",
        description: "Make one 80 mm case.",
        steps: [
          {
            command: {
              type: "primitive.create",
              unit: "mm",
              source: { kind: "box", width: 80, height: 20, depth: 30 },
            },
          },
        ],
      }),
      signal(),
    );
    assert.equal(staged.ok, true);
    assert.equal(proposals.approve(layers, api.revision), true);
    const proposalId = staged.value.id;
    jobs.start(
      layers,
      {
        id: "sensitive",
        kind: "preview",
        request: "p",
        revision: api.revision,
        requiresEditing: false,
      },
      async () => ({
        ok: true,
        revision: api.revision,
        value: {},
        blob: new Blob(["preview"], { type: "image/png" }),
      }),
    );
    await new Promise((resolve) => setImmediate(resolve));
    assert.ok(jobs.lookup(layers, "sensitive").blob);
    run.clearGrant();
    jobs.clearGrant();
    assert.equal(proposals.lookup(layers, proposalId), undefined);
    assert.equal(proposals.current, undefined);
    assert.equal(jobs.lookup(layers, "sensitive"), undefined);
    const result = await run(job("apply_approved_proposal", { proposalId }), signal());
    assert.equal(result.error.code, "not_found");
    assert.equal(layers.undoCount, 0);
  } finally {
    layers.dispose();
  }
});

test("save and export check authority after encoding and before browser handoff or a Library write", async () => {
  const { layers } = createHeadlessEditor();
  const library = new ProjectLibrary(indexedDB, crypto.randomUUID());
  const data = saveSculptProject(layers.project);
  let downloads = 0;
  const browser = new ProjectBrowser(library, {
    changed() {},
    ready: () => true,
    key: () => "stable",
    encode: async () => data,
    handoff: async () => {
      downloads++;
    },
  });
  try {
    const first = await browser.saveCurrentForAgent("Original", signal(), () => true);
    let checks = 0;
    await assert.rejects(
      browser.saveCurrentForAgent("Renamed", signal(), () => ++checks < 2),
      /cancelled/,
    );
    assert.equal(checks, 2);
    assert.equal((await library.read(first.id)).record.name, "Original");
    await assert.rejects(
      browser.exportCurrentForAgent(signal(), () => false),
      /cancelled/,
    );
    assert.equal(downloads, 0);
    const result = await browser.exportCurrentForAgent(signal(), () => true);
    assert.equal(result.status, "download_requested");
    assert.equal(downloads, 1);
  } finally {
    layers.dispose();
    library.close();
  }
});
