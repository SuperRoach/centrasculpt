import { randomBytes, randomInt } from "node:crypto";

const lifetime = 120000;
const maxBody = 16384;
const secret = () => randomBytes(24).toString("base64url");

// Accept the editor's single, direct data channel only. No media or relay candidates.
function validDescription(sdp) {
  return (
    typeof sdp === "string" &&
    sdp.length < maxBody &&
    sdp.startsWith("v=0\r\n") &&
    /^m=application \d+ UDP\/DTLS\/SCTP webrtc-datachannel\r?$/m.test(sdp) &&
    sdp.match(/^m=/gm)?.length === 1 &&
    /^a=fingerprint:sha-256 (?:[a-f\d]{2}:){31}[a-f\d]{2}\r?$/im.test(sdp) &&
    sdp.split("\n").every((line) => !line.startsWith("a=candidate:") || / typ host\b/.test(line))
  );
}

export function pairingRooms(now = Date.now) {
  const rooms = new Map();
  let attempts = 0,
    windowEnd = 0;
  function forget(code) {
    clearTimeout(rooms.get(code)?.timer);
    rooms.delete(code);
  }
  return ({ action, code, token, sdp }) => {
    const time = now();
    if (action === "probe") return { enabled: true };
    if (action === "create" || action === "join") {
      if (time >= windowEnd) {
        attempts = 0;
        windowEnd = time + 60000;
      }
      if (++attempts > 60) throw Error("Too many pairing attempts. Try again in a minute.");
    }
    if (action === "create" && validDescription(sdp)) {
      for (const [key, room] of rooms) if (room.expiry <= time) forget(key);
      if (rooms.size >= 16) throw Error("All pairing slots are in use. Try again in two minutes.");
      let id;
      do id = String(randomInt(100000000)).padStart(8, "0");
      while (rooms.has(id));
      const owner = secret();
      const timer = setTimeout(() => forget(id), lifetime);
      timer.unref();
      rooms.set(id, { owner, offer: sdp, expiry: time + lifetime, timer });
      return { code: id, token: owner };
    }
    const room = rooms.get(code);
    if (room && room.expiry > time) {
      if (action === "join" && !room.guest) {
        room.guest = secret();
        return { token: room.guest, sdp: room.offer };
      }
      if (token && action === "cancel" && (token === room.owner || token === room.guest)) {
        forget(code);
        return {};
      }
      if (
        token &&
        token === room.guest &&
        action === "answer" &&
        !room.answer &&
        validDescription(sdp)
      ) {
        room.answer = sdp;
        return {};
      }
      if (token === room.owner && action === "poll") {
        if (room.answer) forget(code);
        return { sdp: room.answer };
      }
    }
    throw Error("Invalid, expired or used pairing code. Create a new code and try again.");
  };
}

function sameOrigin(req) {
  const { host, origin } = req.headers;
  if (
    !host ||
    !origin ||
    (req.headers["sec-fetch-site"] && req.headers["sec-fetch-site"] !== "same-origin")
  )
    return false;
  if (req.socket.encrypted) return origin === `https://${host}`;
  return /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host) && origin === `http://${host}`;
}

export function handoffPlugin() {
  const mount = (server) => {
    const handle = pairingRooms();
    server.middlewares.use(`${server.config.base}__centra-handoff`, async (req, res) => {
      res.setHeader("Content-Type", "application/json");
      res.setHeader("Cache-Control", "no-store");
      if (
        req.method !== "POST" ||
        !sameOrigin(req) ||
        req.headers["content-type"] !== "application/json"
      ) {
        res.writeHead(403).end("{}");
        return;
      }
      let body = "";
      try {
        req.setEncoding("utf8");
        for await (const chunk of req) {
          body += chunk;
          if (body.length > maxBody) {
            res.writeHead(413).end("{}");
            return;
          }
        }
        const data = JSON.parse(body);
        if (!data || typeof data.action !== "string") throw Error();
        try {
          res.end(JSON.stringify(handle(data)));
        } catch (error) {
          res.writeHead(400).end(JSON.stringify({ error: error.message }));
        }
      } catch {
        res.writeHead(400).end("{}");
      }
    });
  };
  return {
    name: "centra-local-handoff",
    apply: "serve",
    configureServer: mount,
    configurePreviewServer: mount,
  };
}
