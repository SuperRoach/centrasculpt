import {
  CHANNEL,
  CHUNK,
  comparisonCode,
  IncomingProject,
  projectHeader,
} from "./quest-handoff-protocol";

type Pair = { code: string; token: string };
type Handoff = {
  encode: () => Promise<{ name: string; data: ArrayBuffer }>;
  pairing: (code: string) => void;
  confirm: (check: string, approve: () => void) => void;
  status: (text: string) => void;
  progress: (bytes: number, size: number) => void;
  complete: (file?: File) => void;
  failed: (message: string) => void;
};

export async function signalServer(body: object, signal?: AbortSignal) {
  const response = await fetch(`${import.meta.env.BASE_URL}__centra-handoff`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
    credentials: "omit",
    redirect: "error",
    mode: "same-origin",
    signal,
    keepalive: !signal,
  });
  const data = await response.json();
  if (!response.ok) throw Error(data.error || "Pairing is unavailable on this server.");
  return data;
}

export function startHandoff(ui: Handoff, code?: string) {
  const sending = !code;
  const controller = new AbortController();
  const { signal } = controller;
  const peer = new RTCPeerConnection({ iceServers: [] });
  let pair: Pair | undefined, channel: RTCDataChannel | undefined;
  let timer = 0;
  let approved = false,
    accepted = false,
    awaitingReceipt = false;
  let incoming: IncomingProject | undefined;
  const stop = () => {
    if (signal.aborted) return;
    controller.abort();
    clearTimeout(timer);
    channel?.close();
    peer.close();
    if (pair) void signalServer({ action: "cancel", ...pair }).catch(() => {});
  };
  const fail = (error: unknown) => {
    if (signal.aborted) return;
    stop();
    ui.failed(error instanceof Error ? error.message : "The connection closed. Try pairing again.");
  };
  function deadline(ms: number, message: string) {
    clearTimeout(timer);
    timer = window.setTimeout(() => fail(Error(message)), ms);
  }
  function transferDeadline() {
    deadline(120000, "The handoff stalled. Keep both devices awake and try again.");
  }
  const closed = () => fail(Error("The other device disconnected or cancelled."));
  peer.onconnectionstatechange = () => {
    if (peer.connectionState === "failed") closed();
  };

  async function send(dc: RTCDataChannel) {
    if (!approved || !accepted) return;
    transferDeadline();
    ui.status("Preparing a copy of the current project…");
    const { name, data } = await ui.encode();
    if (signal.aborted) return;
    const size = data.byteLength;
    const header = JSON.stringify({ name, size });
    projectHeader(header);
    dc.send(header);
    dc.bufferedAmountLowThreshold = 256 * 1024;
    let index = 0;
    const flush = () => {
      if (signal.aborted || awaitingReceipt) return;
      try {
        while (index < size && dc.bufferedAmount < 1024 * 1024) {
          const next = Math.min(index + CHUNK, size);
          dc.send(new Uint8Array(data, index, next - index));
          index = next;
        }
        transferDeadline();
        ui.progress(index, size);
        if (index === size) {
          dc.onbufferedamountlow = null;
          awaitingReceipt = true;
          ui.status("Waiting for confirmation from the other device…");
        }
      } catch (error) {
        fail(error);
      }
    };
    dc.onbufferedamountlow = flush;
    flush();
  }

  function message(dc: RTCDataChannel, data: unknown) {
    if (sending) {
      if (!accepted && data === "accept") {
        accepted = true;
        void send(dc).catch(fail);
        return;
      }
      if (awaitingReceipt && data === "received") {
        stop();
        ui.complete();
        return;
      }
    } else if (approved) {
      if (!incoming && typeof data === "string") {
        incoming = new IncomingProject(projectHeader(data));
        ui.progress(0, incoming.header.size);
        return;
      }
      if (incoming) {
        const file = incoming.append(data);
        ui.progress(incoming.bytes, incoming.header.size);
        if (file) {
          dc.send("received");
          ui.complete(file);
          // Leave the channel alive until the sender gets the receipt and closes it.
          dc.onmessage = null;
          dc.onclose = dc.onerror = stop;
          peer.onconnectionstatechange = null;
          clearTimeout(timer);
          timer = window.setTimeout(stop, 5000);
        } else if (incoming.bytes % (1024 * 1024) === 0) transferDeadline();
        return;
      }
    }
    throw Error("Unexpected handoff message. Start a new pairing.");
  }

  function bind(dc: RTCDataChannel) {
    if (
      channel ||
      dc.label !== CHANNEL ||
      !dc.ordered ||
      dc.maxRetransmits !== null ||
      dc.maxPacketLifeTime !== null
    )
      return fail(Error("Unsupported handoff channel."));
    channel = dc;
    dc.binaryType = "arraybuffer";
    dc.onclose = dc.onerror = closed;
    dc.onmessage = (event) => {
      if (signal.aborted) return;
      try {
        message(dc, event.data);
      } catch (error) {
        fail(error);
      }
    };
    dc.onopen = () => {
      if (signal.aborted) return;
      pair = undefined;
      deadline(120000, "Approval timed out. Pair again to transfer the project.");
      try {
        ui.confirm(comparisonCode(peer), () => {
          if (approved || signal.aborted) return;
          approved = true;
          ui.status("Waiting for the other device to approve…");
          if (sending) void send(dc).catch(fail);
          else {
            try {
              dc.send("accept");
            } catch (error) {
              fail(error);
            }
          }
        });
      } catch (error) {
        fail(error);
      }
    };
  }

  // Gather all local candidates before signaling, so each side shares one description.
  async function localSDP() {
    await peer.setLocalDescription();
    signal.throwIfAborted();
    if (peer.iceGatheringState !== "complete") {
      await new Promise<void>((resolve, reject) => {
        peer.onicegatheringstatechange = () => {
          if (peer.iceGatheringState === "complete") resolve();
        };
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
    }
    if (!peer.localDescription) throw Error("Pairing failed. Try again.");
    return peer.localDescription.sdp;
  }
  async function connect() {
    deadline(15000, "Pairing failed. Check your local network and try again.");
    if (code) {
      peer.ondatachannel = (event) => bind(event.channel);
      const offer = await signalServer({ action: "join", code }, signal);
      pair = { code, token: offer.token };
      await peer.setRemoteDescription({ type: "offer", sdp: offer.sdp });
      const sdp = await localSDP();
      await signalServer({ action: "answer", ...pair, sdp }, signal);
    } else {
      bind(peer.createDataChannel(CHANNEL));
      pair = await signalServer({ action: "create", sdp: await localSDP() }, signal);
      if (!pair || !/^\d{8}$/.test(pair.code)) throw Error("Invalid pairing response.");
      ui.pairing(pair.code);
      deadline(120000, "The code expired. Create a new code to retry.");
      while (!signal.aborted) {
        await new Promise((resolve) => setTimeout(resolve, 800));
        const { sdp } = await signalServer({ action: "poll", ...pair }, signal);
        if (!sdp) continue;
        await peer.setRemoteDescription({ type: "answer", sdp });
        break;
      }
    }
    if (signal.aborted || channel?.readyState === "open") return;
    ui.status("Connecting directly to the other device…");
    deadline(30000, "Could not connect. Use the same Wi-Fi and check for network isolation.");
  }
  void connect().catch(fail);
  return stop;
}
