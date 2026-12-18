import { mkdirSync, writeFileSync } from "node:fs";

const output = "work/clay-audio";
mkdirSync(output, { recursive: true });

const rate = 48000,
  tau = 2 * Math.PI;
let seed = 347;
const noise = () => {
  seed = (seed * 16807) % 2147483647;
  return seed / 1073741824 - 1;
};
function low(hz) {
  let y = 0;
  const k = 1 - Math.exp((-tau * hz) / rate);
  return (x) => (y += k * (x - y));
}
function save(name, a) {
  const b = Buffer.alloc(44 + 2 * a.length);
  b.write("RIFF");
  b.writeUInt32LE(b.length - 8, 4);
  b.write("WAVEfmt ", 8);
  [16, 65537, rate, 2 * rate, 1048578].forEach((v, i) => {
    b.writeUInt32LE(v, 16 + i * 4);
  });
  b.write("data", 36);
  b.writeUInt32LE(b.length - 44, 40);
  a.forEach((v, i) => {
    b.writeInt16LE(Math.round(v * 32767), 44 + i * 2);
  });
  writeFileSync(`${output}/${name}.wav`, b);
  console.log(name, b.length, "peak", Math.max(...a.slice(0, 48000).map(Math.abs)), "rms", rms(a));
}
const rms = (a) => Math.sqrt(a.reduce((s, x) => s + x * x, 0) / a.length);
const [air, body, bass, grain, flutter, soft] = [3900, 940, 270, 95, 7, 2800].map(low);
const n = 3 * rate,
  overlap = rate / 4;
const raw = Array.from({ length: n + overlap }, () => {
  const x = air(noise()),
    y = body(x),
    z = bass(y);
  return soft((y - z + 0.29 * (x - y)) * (1 + 3 * grain(noise()) + 7 * flutter(noise())));
});
const loop = raw.slice(0, n).map((x, i) => {
  if (i >= overlap) return x;
  const angle = ((i / overlap) * tau) / 4;
  return x * Math.sin(angle) + raw[n + i] * Math.cos(angle);
});
const scale = 0.051 / rms(loop);
const foam = loop.map((x) => x * scale);
const [skin, wood, round] = [1600, 380, 710].map(low);
const tup = Array.from({ length: 8640 }, (_, i) => {
  const t = i / rate,
    x = skin(noise());
  return (
    round(
      (1 - Math.exp(-t * 780)) *
        (0.26 * Math.sin(tau * (117 * t + 1.35 * (1 - Math.exp(-t * 80)))) * Math.exp(-t * 38) +
          (0.85 * wood(x) + 0.32 * x) * Math.exp(-t * 55)),
    ) * Math.min(1, (0.18 - t) * 50)
  );
});
function sweep(link) {
  let pos = 0;
  return Array.from({ length: 4 * rate }, (_, i) => {
    const t = i / rate,
      p = Math.sin((Math.PI * t) / 4) ** 2,
      j = Math.floor(pos);
    const v = foam[j] + (foam[(j + 1) % n] - foam[j]) * (pos - j);
    pos = (pos + 2 ** ((link ? p : 0) / 12)) % n;
    return v * (0.9 + 0.1 * p) * Math.min(1, t / 0.035, (4 - t) / 0.08);
  });
}
const a = sweep(false),
  b = sweep(true),
  gap = Array(rate / 2).fill(0);
console.log(
  "AB rms",
  rms(a),
  rms(b),
  "seam",
  foam[0] - foam[n - 1],
  "peak",
  foam.reduce((v, x) => Math.max(v, Math.abs(x)), 0),
);
save("foam", foam);
save("tup", tup);
save("clay-AB", [...a, ...gap, ...b, ...gap, ...tup, ...gap]);
