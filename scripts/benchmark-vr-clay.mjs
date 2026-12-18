import "./compile-core.mjs";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { dirname } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "@playwright/test";
import { createServer } from "vite";

const mode = process.argv[2] ?? "host";
if (mode === "report") {
  const { rows, state, smoke } = JSON.parse(readFileSync(process.argv[3], "utf8"));
  if (state !== "complete" || rows.length !== (smoke ? 4 : 36))
    throw Error("Incomplete comparison");
  const table = [];
  for (const grid of new Set(rows.map((row) => row.resolution))) {
    for (const candidate of new Set(rows.map((r) => r.candidate))) {
      const group = rows.filter((r) => r.resolution === grid && r.candidate === candidate);
      const pair = (get) =>
        [group[0].baseline ?? "baseline", candidate].map((v) => {
          const values = group
            .filter((r) => r.variant === v)
            .map(get)
            .sort((a, b) => a - b);
          return values[Math.floor(values.length / 2)];
        });
      const first = pair((r) => r.triggerToNear.p95);
      const column = (get) =>
        pair(get)
          .map((n) => n?.toFixed(2) ?? "—")
          .join(" → ");
      table.push({
        grid,
        candidate,
        first95: column((r) => r.triggerToNear.p95),
        reduction: first[0] ? ((1 - first[1] / first[0]) * 100).toFixed(1) + "%" : "—",
        continuous95: column((r) => r.continuous.p95),
        ready95: column((r) => r.releaseToReady.p95),
        cpu99: column((r) => r.frameCPU.p99),
        calls50: column((r) => r.drawCalls?.p50),
        calls95: column((r) => r.drawCalls?.p95),
        callback95: column((r) => r.callback.p95),
        queue95: column((r) => r.queueAge.p95),
        peakMiB: column((r) => r.peakBytes / 1024 ** 2),
        missed: group.reduce((n, r) => n + r.missed, 0),
      });
    }
  }
  console.table(table);
  process.exit(0);
}
if (!["host", "paced", "desktop", "serve"].includes(mode))
  throw Error("Choose host, paced, desktop, serve or report <file>");
const smoke = process.env.VR_FACE_QUICK === "1";
const detail = process.env.VR_FACE_DETAIL === "1";
const batches = process.env.VR_FACE_BATCH === "1";
const output = process.env.VR_FACE_REPORT ?? "work/vr-face/" + mode + "-" + Date.now() + ".json";
mkdirSync(dirname(output), { recursive: true });
const report = {
  mode,
  smoke,
  detail,
  batches,
  revision: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
  host: cpus()[0].model,
  node: process.version,
  rows: [],
  state: "running",
};
function save() {
  writeFileSync(output, JSON.stringify(report, null, 2));
}
function record(row) {
  report.rows.push(row);
  console.log(
    row.resolution,
    row.candidate,
    row.pair,
    row.variant,
    "p95 ms",
    row.triggerToNear.p95,
    row.continuous.p95,
    row.frameCPU.p95,
    "missed presses",
    row.missed,
  );
  save();
}
console.log("Report", output);
if (mode === "host" || mode === "paced") {
  const { compareFaces } = await import("./fixtures/vr-face.mjs");
  let next = 0;
  const frame = async (_, run) => {
    if (mode === "paced") {
      const now = performance.now();
      if (next < now) next = now;
      else await delay(next - now);
      next += 1000 / 90;
    }
    return run(() => {});
  };
  try {
    await compareFaces(frame, record, smoke ? 1 : 3, smoke ? [64] : undefined, detail, batches);
    report.state = "complete";
  } catch (error) {
    report.state = "failed";
    report.error = String(error);
    throw error;
  } finally {
    save();
  }
} else {
  const port = Number(process.env.VR_FACE_PORT ?? 5391);
  const origin = "http://127.0.0.1:" + port;
  const pageURL = new URL("/scripts/fixtures/vr-face.html", origin);
  if (smoke) pageURL.searchParams.set("quick", "1");
  if (detail) pageURL.searchParams.set("detail", "1");
  if (batches) pageURL.searchParams.set("batches", "1");
  const url = pageURL.href;
  const server = await createServer({
    configFile: false,
    server: { host: "127.0.0.1", port, strictPort: true, hmr: false, watch: null },
    plugins: [
      {
        name: "vr-face-replay",
        configureServer(server) {
          server.middlewares.use("/__vr_face", async (req, res) => {
            if (req.method !== "POST" || req.headers.origin !== origin) {
              res.writeHead(403).end();
              return;
            }
            try {
              let body = "";
              for await (const chunk of req) {
                body += chunk;
                if (body.length > 65536) throw Error("Oversized result");
              }
              const { row, state, device, error } = JSON.parse(body);
              if (device) report.device = device;
              if (row) record(row);
              if (state) {
                report.state = state;
                report.error = error;
                save();
                console.log(state, error ?? "");
              }
              res.writeHead(204).end();
            } catch {
              res.writeHead(400).end();
            }
          });
        },
      },
    ],
  });
  await server.listen();
  if (mode === "serve") console.log("Open in Quest Browser", url);
  else {
    let browser;
    try {
      browser = await chromium.launch({ headless: true });
      const page = await browser.newPage();
      page.on("pageerror", (error) => console.error(error));
      page.on("console", (message) => {
        if (message.type() === "error") console.error(message.text());
      });
      await page.goto(url);
      await page.getByText("Run desktop").click({ timeout: 15000 });
      await page.waitForFunction(() => document.body.dataset.done, undefined, { timeout: 1800000 });
      if (report.state !== "complete") throw Error(report.error ?? "Incomplete desktop run");
    } finally {
      await browser?.close();
      await server.close();
    }
  }
}
