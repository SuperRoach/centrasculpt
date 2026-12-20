import { MAGIC, MAX_PROJECT_BYTES } from "./project-format";

export const CHUNK = 16 * 1024;
export const CHANNEL = "centra-form-v1";

export function comparisonCode(
  peer: Pick<RTCPeerConnection, "localDescription" | "remoteDescription">,
) {
  const descriptions = [peer.localDescription, peer.remoteDescription];
  // Compare parts of both negotiated certificate fingerprints, in offer/answer order.
  return ["offer", "answer"]
    .map((type) => {
      const fingerprint = descriptions
        .find((d) => d?.type === type)
        ?.sdp.match(/^a=fingerprint:sha-256 ((?:[a-f\d]{2}:){31}[a-f\d]{2})\r?$/im)?.[1];
      if (!fingerprint) throw Error("Could not verify this connection.");
      return fingerprint.replaceAll(":", "").slice(0, 6).toUpperCase();
    })
    .join(" ");
}

export function projectHeader(text: string): { name: string; size: number } {
  if (text.length > 1024) throw Error("Invalid handoff header.");
  const { name, size } = JSON.parse(text);
  if (
    typeof name !== "string" ||
    name.length > 255 ||
    !/^.+\.form$/i.test(name) ||
    /[\\/\p{Cc}\p{Cf}]/u.test(name)
  )
    throw Error("Invalid .form file name.");
  if (!Number.isSafeInteger(size) || size < 16 || size > MAX_PROJECT_BYTES)
    throw Error("Invalid .form file size.");
  return { name, size };
}

export class IncomingProject {
  private readonly chunks: ArrayBuffer[] = [];
  bytes = 0;
  constructor(readonly header: ReturnType<typeof projectHeader>) {}
  append(data: unknown) {
    const { name, size } = this.header;
    if (
      !(data instanceof ArrayBuffer) ||
      !data.byteLength ||
      data.byteLength !== Math.min(size - this.bytes, CHUNK)
    )
      throw Error("Unexpected handoff data.");
    if (!this.bytes && !MAGIC.every((value, i) => new Uint8Array(data)[i] === value))
      throw Error("This file is not a Centra Sculpt project.");
    this.chunks.push(data);
    this.bytes += data.byteLength;
    if (this.bytes === size) {
      const file = new File(this.chunks, name, { type: "application/x-centra-sculpt" });
      this.chunks.length = 0;
      return file;
    }
  }
}
