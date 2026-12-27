import assert from "node:assert/strict";
import test from "node:test";
import { openSculptProject } from "../work/test-build/project.mjs";
import {
  confirmProjectReplacement,
  leaveForProject,
  newProjectData,
  showProjectAction,
} from "../work/test-build/project-workflow.mjs";
import { SparseSDFVolume } from "../work/test-build/sparse-sdf.mjs";

const settings = {
  mode: "paint",
  radius: 0.22,
  strength: 0.35,
  hardness: 0,
  camera: { position: [2, 2, 3], target: [0, 0, 0] },
};
for (const resolution of [64, 128, 192])
  for (const contents of ["empty", "sphere"])
    test(`New Project ${resolution} ${contents} is a valid independent native project`, () => {
      const project = openSculptProject(newProjectData(resolution, contents, settings));
      assert.equal(project.layerStack.layers.length, 1);
      const layer = project.layerStack.layers[0];
      assert.equal(layer.volume.resolution, resolution);
      assert(layer.editable);
      assert.equal(project.settings.mode, "add");
      assert.equal(settings.mode, "paint");
      assert(layer.volume instanceof SparseSDFVolume);
      assert.equal(layer.volume.step, 3.2 / (resolution - 1));
      assert.equal(layer.volume.sampleLocal({ x: 0, y: 0, z: 0 }) < 0, contents === "sphere");
      assert.equal(layer.volume.readVoxel(0), layer.volume.defaultValue);
      assert.equal(layer.procedural, undefined);
    });
test("New Project rejects malformed choices before allocating", () => {
  for (const [r, c] of [
    [512, "empty"],
    [64, "invalid"],
    [NaN, "sphere"],
  ])
    assert.throws(() => newProjectData(r, c, settings));
});
for (const environment of ["studio", "passthrough"])
  test(`${environment} project handoff waits for exit and rechecks busy state`, async () => {
    let shown = 0,
      finish;
    const session = {
      state: "presenting",
      exit: () =>
        new Promise((resolve) => {
          finish = () => {
            session.state = "ready";
            resolve();
          };
        }),
    };
    const pending = leaveForProject(
      session,
      () => true,
      () => shown++,
    );
    assert.equal(shown, 0);
    finish();
    await pending;
    assert.equal(shown, 1);
    await assert.rejects(
      leaveForProject(
        { state: "presenting", exit: async () => {} },
        () => true,
        () => shown++,
      ),
    );
    await assert.rejects(
      leaveForProject(
        { state: "ready", exit: async () => {} },
        () => false,
        () => shown++,
      ),
    );
    assert.equal(shown, 1);
  });
test("only opening a file over unsaved edits asks for replacement confirmation", () => {
  const browser = { dirty: true, port: { pristine: () => false } };
  const unexpected = () => assert.fail("Unexpected confirmation");
  for (const source of ["library", "recovery"])
    assert.equal(confirmProjectReplacement(source, browser, unexpected), true);
  for (const choice of [false, true]) {
    let count = 0;
    assert.equal(
      confirmProjectReplacement("file", browser, () => {
        count++;
        return choice;
      }),
      choice,
    );
    assert.equal(count, 1);
  }
  browser.dirty = false;
  assert.equal(confirmProjectReplacement("file", browser, unexpected), true);
  browser.dirty = true;
  browser.port.pristine = () => true;
  assert.equal(confirmProjectReplacement("file", browser, unexpected), true);
});

for (const [action, id, before, click] of [
  ["print", "open-export", "stl", true],
  ["export", "open-export", "glb", true],
  ["shapes", "personal-shapes", "sculpt", true],
  ["new", "new-project", null, true],
  ["recover", "restore-recovery", "checkpoints", false],
  ["open", "open-project", null, false],
  ["save", "save-project", null, false],
]) {
  test(`Quest ${action} hands off to the right desktop control after XR exit`, async () => {
    const calls = [];
    const session = {
      state: "presenting",
      async exit() {
        calls.push("exit");
        this.state = "ready";
      },
    };
    await leaveForProject(
      session,
      () => true,
      () =>
        showProjectAction(action, {
          target(control) {
            assert.equal(control, id);
            return {
              scrollIntoView() {
                calls.push("scroll");
              },
              focus() {
                calls.push("focus");
              },
              click() {
                calls.push("click");
              },
            };
          },
          selectFormat(format) {
            calls.push(format);
          },
          showShapes() {
            calls.push("sculpt");
          },
          showCheckpoints() {
            calls.push("checkpoints");
          },
          message(text) {
            assert.match(text, /browser panel/);
          },
        }),
    );
    assert.deepEqual(calls, [
      "exit",
      ...(before ? [before] : []),
      "scroll",
      "focus",
      ...(click ? ["click"] : []),
    ]);
  });
}
