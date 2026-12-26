import assert from "node:assert/strict";
import { Readable } from "node:stream";
import test from "node:test";
import { handoffPlugin, pairingRooms } from "../scripts/quest-handoff-vite.mjs";
import { MAGIC, MAX_PROJECT_BYTES } from "../work/test-build/project-format.mjs";
import { canShareForm, prepareHandoffCopy } from "../work/test-build/quest-handoff-files.mjs";
import {
  CHUNK,
  comparisonCode,
  IncomingProject,
  projectHeader,
} from "../work/test-build/quest-handoff-protocol.mjs";

function description(byte) {
  return (
    "v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\na=fingerprint:sha-256 " +
    Array(32).fill(byte).join(":") +
    "\r\n"
  );
}
const offer = description("9b"),
  answer = description("e1");
test("pairing codes permit one guest and one handoff, with separate owner and guest rights", () => {
  const signal = pairingRooms();
  const owner = signal({ action: "create", sdp: offer });
  const { code } = owner;
  assert.match(code, /^\d{8}$/);
  assert.equal(signal({ action: "poll", ...owner }).sdp, undefined);
  assert.throws(() => signal({ action: "answer", code, sdp: answer }));
  const guest = signal({ action: "join", code });
  assert.equal(guest.sdp, offer);
  assert.notEqual(guest.token, owner.token);
  assert.throws(() => signal({ action: "join", code }));
  assert.throws(() => signal({ action: "cancel", code, token: "wrong" }));
  assert.throws(() => signal({ action: "poll", code, token: guest.token }));
  assert.throws(() => signal({ action: "answer", ...owner, sdp: answer }));
  signal({ action: "answer", code, token: guest.token, sdp: answer });
  assert.throws(() => signal({ action: "answer", code, token: guest.token, sdp: answer }));
  assert.equal(signal({ action: "poll", ...owner }).sdp, answer);
  assert.throws(() => signal({ action: "poll", ...owner }));
  assert.throws(() => signal({ action: "join", code }));
});

test("pairing expires after two minutes, supports cancellation and limits attempts", () => {
  let time = 0;
  const signal = pairingRooms(() => time);
  const auth = signal({ action: "create", sdp: offer });
  time += 120000;
  assert.throws(() => signal({ action: "join", code: auth.code }));
  const owner = signal({ action: "create", sdp: offer });
  const guest = signal({ action: "join", code: owner.code });
  signal({ action: "cancel", code: owner.code, token: guest.token });
  assert.throws(() => signal({ action: "poll", ...owner }));
  const other = signal({ action: "create", sdp: offer });
  signal({ action: "cancel", ...other });
  assert.throws(() => signal({ action: "join", code: other.code }));
  for (let i = 0; i < 60; i++) assert.throws(() => signal({ action: "join", code: "x" }));
  assert.throws(() => signal({ action: "create", sdp: offer }), /Too many pairing/);
  time += 60000;
  for (let i = 0; i < 16; i++) signal({ action: "create", sdp: offer });
  assert.throws(() => signal({ action: "create", sdp: offer }), /pairing slots/);
});

test("only data-only SDP is accepted", () => {
  const signal = pairingRooms();
  for (const sdp of [
    "",
    null,
    "v=0",
    `${offer}m=audio 92 RTP/AVP 0\r\n`,
    `${offer}a=candidate:123 1 udp 1 127.0.0.1 123 typ relay\r\n`,
    offer.repeat(100),
  ]) {
    assert.throws(() => signal({ action: "create", sdp }));
  }
});

test("signaling accepts small same-origin JSON only, over TLS or loopback", async () => {
  let route;
  handoffPlugin().configurePreviewServer({
    config: { base: "/editor/" },
    middlewares: {
      use(path, handler) {
        assert.equal(path, "/editor/__centra-handoff");
        route = handler;
      },
    },
  });
  async function probe(
    origin,
    encrypted = false,
    body = '{"action":"probe"}',
    host = "localhost:4173",
    method = "POST",
    type = "application/json",
  ) {
    const req = Readable.from([body]);
    req.socket = { encrypted };
    req.method = method;
    req.headers = { host, origin, "content-type": type };
    const res = {
      status: 200,
      setHeader() {},
      writeHead(status) {
        this.status = status;
        return this;
      },
      end(text) {
        this.body = JSON.parse(text);
      },
    };
    await route(req, res);
    return res;
  }
  const local = "http://localhost:4173";
  assert.deepEqual((await probe(local)).body, { enabled: true });
  assert.equal((await probe("http://untrusted.invalid")).status, 403);
  assert.equal((await probe(local, false, undefined, undefined, "GET")).status, 403);
  assert.equal((await probe(local, false, undefined, undefined, "POST", "text/plain")).status, 403);
  assert.equal((await probe(local, false, "{}")).status, 400);
  assert.equal((await probe(local, false, "x".repeat(16385))).status, 413);
  assert.equal((await probe("http://centra.local", false, undefined, "centra.local")).status, 403);
  assert.equal((await probe("https://centra.local", true, undefined, "centra.local")).status, 200);
});

test("both devices show the same pair of fingerprint prefixes", () => {
  const a = { type: "offer", sdp: offer },
    b = { type: "answer", sdp: answer };
  const check = comparisonCode({ localDescription: a, remoteDescription: b });
  assert.equal(check, "9B9B9B E1E1E1");
  assert.equal(comparisonCode({ localDescription: b, remoteDescription: a }), check);
  assert.throws(() => comparisonCode({ localDescription: a, remoteDescription: null }));
});

test("handoff rejects invalid project headers, bad signatures and truncated or excess chunks", async () => {
  for (const name of [
    "test.stl",
    ".form",
    "../../file.form",
    "C:\\evil.form",
    "\nfile.form",
    "x\u202efile.form",
    null,
  ]) {
    assert.throws(() => projectHeader(JSON.stringify({ name, size: 100 })));
  }
  const name = "Grip.form";
  for (const size of [-1, 0, 15, MAX_PROJECT_BYTES + 1, 20.5, "22"])
    assert.throws(() => projectHeader(JSON.stringify({ name, size })));
  const input = new IncomingProject(projectHeader(JSON.stringify({ name, size: CHUNK + 30 })));
  assert.throws(() => input.append(new ArrayBuffer(4)));
  assert.throws(() => input.append(new ArrayBuffer(CHUNK)), /Pliant project/);
  const bytes = new Uint8Array(CHUNK + 30).fill(7);
  bytes.set(MAGIC);
  assert.equal(input.append(bytes.slice(0, CHUNK).buffer), undefined);
  assert.throws(() => input.append(new ArrayBuffer(31)));
  const file = input.append(bytes.slice(CHUNK).buffer);
  assert.equal(file.name, name);
  assert.deepEqual(new Uint8Array(await file.arrayBuffer()), bytes);
  assert.throws(() => input.append(new ArrayBuffer(1)));
});

test("manual handoff prepares the native .form and waits for a separate share action", async () => {
  const shared = [];
  const checked = [];
  const host = {
    canShare: ({ files }) => {
      const [file] = files;
      assert.equal(file.type, "application/x-centra-sculpt");
      assert.match(file.name, /\.form$/);
      checked.push(file);
      return true;
    },
    share: async ({ files }) => shared.push(...files),
  };
  assert.ok(canShareForm(host));
  const data = new Uint8Array([...MAGIC, 1, 2, 3]);
  const controller = new AbortController();
  const { file, share } = await prepareHandoffCopy(
    async (signal) => {
      assert.equal(signal, controller.signal);
      return { name: "Grip.form", data: data.buffer };
    },
    controller.signal,
    host,
  );
  assert.equal(file.name, "Grip.form");
  assert.equal(checked.length, 2);
  assert.equal(checked[1], file);
  assert.deepEqual(new Uint8Array(await file.arrayBuffer()), data);
  assert.equal(shared.length, 0);
  await share();
  assert.deepEqual(shared, [file]);
  controller.abort();
  assert.throws(share, { name: "AbortError" });
  assert.equal(shared.length, 1);
});

test("manual handoff keeps downloads available when file sharing is missing or rejects the actual copy", async () => {
  const share = () => assert.fail("Never invoke a share sheet during probing");
  const encode = async () => ({ name: "Large.form", data: new ArrayBuffer(2000) });
  const signal = new AbortController().signal;
  for (const host of [
    {},
    { share },
    { share, canShare: () => false },
    {
      share,
      canShare() {
        throw Error("Permissions");
      },
    },
  ]) {
    assert.equal(canShareForm(host), false);
    const result = await prepareHandoffCopy(encode, signal, host);
    assert.equal(result.share, undefined);
    assert.equal(result.file.size, 2000);
  }
  const host = { share, canShare: ({ files }) => files[0].size < 1000 };
  assert.ok(canShareForm(host));
  assert.equal((await prepareHandoffCopy(encode, signal, host)).share, undefined);
});

test("closing handoff discards late results and failed guards never create a share action", async () => {
  const controller = new AbortController();
  const pending = prepareHandoffCopy(
    async () => {
      controller.abort();
      return { name: "Late.form", data: new ArrayBuffer(42) };
    },
    controller.signal,
    { canShare: () => assert.fail("Late result probed the browser"), share: () => {} },
  );
  await assert.rejects(pending, { name: "AbortError" });
  const signal = new AbortController().signal;
  await assert.rejects(
    prepareHandoffCopy(async () => {
      throw Error("Project changed");
    }, signal),
    /Project changed/,
  );
  await assert.rejects(
    prepareHandoffCopy(async () => ({ name: "Grip.stl", data: new ArrayBuffer(42) }), signal),
    /\.form/,
  );
});
