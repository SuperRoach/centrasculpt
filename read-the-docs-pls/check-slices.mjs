// Optional offline check for the guide's two Unified Boolean STL downloads on macOS.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Turn Y up into Z up before import. Bambu's CLI rotation can leave the part above the bed.
function upright(stl) {
  const data = Buffer.from(stl);
  assert.equal(data.length, 84 + data.readUInt32LE(80) * 50);
  let floor = Infinity;
  for (let i = 84; i < data.length; i += 50)
    for (const offset of [16, 28, 40]) floor = Math.min(floor, data.readFloatLE(i + offset));
  for (let i = 84; i < data.length; i += 50) {
    // Rotate the normal too, but translate only the three vertices.
    for (const offset of [0, 12, 24, 36]) {
      const y = data.readFloatLE(i + offset + 4);
      data.writeFloatLE(-data.readFloatLE(i + offset + 8), i + offset + 4);
      data.writeFloatLE(offset === 0 ? y : y - floor, i + offset + 8);
    }
  }
  return data;
}

// Read only the relative-extrusion, straight-line Bambu output used in these checks.
function walls(gcode) {
  assert.match(gcode, /^; layer_height = 0\.2$/m);
  assert.match(gcode, /^; nozzle_diameter = 0\.4$/m);
  assert.match(gcode, /^M83\b/m);
  assert.doesNotMatch(gcode, /^(?:M82|G2|G3)\b/m);
  const layers = new Map();
  let z, wall, previous = [0, 0];
  for (const line of gcode.split("\n")) {
    if (line.startsWith("; Z_HEIGHT: ")) z = Number(line.slice(12));
    if (line.startsWith("; FEATURE: ")) wall = /^; FEATURE: (Outer|Overhang) wall$/.test(line);
    if (!/^G[01] [XY]/.test(line)) continue;
    const move = Object.fromEntries([...line.matchAll(/ ([XYE])([.\d-]+)/g)].map(([, k, v]) => [k, Number(v)]));
    const next = [move.X ?? previous[0], move.Y ?? previous[1]];
    if (wall && move.E > 0) {
      if (!layers.has(z)) layers.set(z, []);
      layers.get(z).push([previous, next]);
    }
    previous = next;
  }
  return layers;
}

// Intersect wall toolpaths with a line through the pockets or across the front.
function crossings(segments, axis, value) {
  const hits = [];
  const other = 1 - axis;
  for (const [a, b] of segments) {
    if ((a[axis] < value) === (b[axis] < value)) continue;
    const t = (value - a[axis]) / (b[axis] - a[axis]);
    hits.push(a[other] + t * (b[other] - a[other]));
  }
  return hits.sort((a, b) => a - b);
}

function verify(task, gcode) {
  const layers = walls(gcode);
  const height = task === "holder" ? 27 : 17;
  assert.equal(layers.size, height / 0.2);
  assert.equal(Math.max(...layers.keys()), height);
  const [x, y] = [0, 1].map(axis => {
    const coords = layers.get(5).flat().map(p => p[axis]);
    return (Math.min(...coords) + Math.max(...coords)) / 2;
  });
  if (task === "holder") {
    for (const z of [6, 6.2, 22, 27]) {
      const hits = crossings(layers.get(z), 1, y);
      assert.equal(hits.length, z === 6 ? 2 : 8, "Check the three pockets at " + z + " mm");
      if (z > 6) {
        for (const [i, offset] of [-24, 0, 24].entries()) {
          const [left, right] = hits.slice(1 + 2 * i, 3 + 2 * i);
          assert(Math.abs((left + right) / 2 - x - offset) < 1 && Math.abs(right - left - 8) < 1.5,
            "Unexpected pocket position or width at " + z + " mm");
        }
      }
    }
    console.log("Holder · 27 mm upright, floor at 6 mm, three openings from 6.2 mm to the top");
  } else {
    // At each window centre, the front wall recedes between two raised strokes.
    const front = (z, dx) => crossings(layers.get(z), 0, x + dx)[0];
    for (const [letter, dx, bottom] of [["O", -2.75, 6.8], ["R", 1.5, 8.6]]) {
      const surface = front(5, dx);
      assert(Math.abs(surface - front(9.6, dx)) < 0.1, letter + " window filled");
      for (const z of [bottom, 10.4])
        assert(surface - front(z, dx) > 0.6, letter + " stroke missing at " + z + " mm");
      const sides = crossings(layers.get(9.6), 1, surface - 0.5);
      for (const sign of [-1, 1])
        assert(sides.some(v => (v - x - dx) * sign > 0.7 && (v - x - dx) * sign < 1.7),
          letter + " missing a side at 9.6 mm");
    }
    console.log("FORM · 17 mm upright, both windows open at 9.6 mm and capped at 10.4 mm");
  }
}

export async function checkSlice(task, stl) {
  assert(task === "holder" || task === "label");
  const dir = await mkdtemp(join(tmpdir(), "centra-slice-"));
  const home = join(dir, "home");
  const prefs = join(home, "Library", "Preferences");
  const input = join(dir, task + ".stl");
  try {
    // --datadir alone leaves AppKit free to prompt about restoring a crashed GUI session.
    await mkdir(prefs, { recursive: true });
    await writeFile(join(prefs, "com.bambulab.bambu-studio.plist"),
      '<plist version="1.0"><dict><key>ApplePersistenceIgnoreState</key><true/>' +
      '<key>NSQuitAlwaysKeepsWindows</key><false/></dict></plist>');
    await writeFile(input, upright(stl));
    execFileSync("/Applications/BambuStudio.app/Contents/MacOS/BambuStudio", [
      "--datadir", join(home, "conf"), "--outputdir", dir,
      "--orient", "0", "--arrange", "1", "--slice", "0", input,
    ], {
      cwd: dir, timeout: 60000, killSignal: "SIGKILL", stdio: ["ignore", "inherit", "inherit"],
      env: { ...process.env, HOME: home, CFFIXED_USER_HOME: home, TMPDIR: dir + "/", ApplePersistenceIgnoreState: "YES" },
    });
    const result = JSON.parse(await readFile(join(dir, "result.json"), "utf8"));
    assert.equal(result.return_code, 0, result.error_string);
    assert.equal(result.sliced_plates[0].warning_message, "");
    verify(task, await readFile(join(dir, "plate_1.gcode"), "utf8"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
