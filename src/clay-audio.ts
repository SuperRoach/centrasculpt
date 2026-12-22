import type { WebXRManager } from "three";

let context: AudioContext | undefined, master: GainNode | undefined;
let foam: AudioBuffer | undefined, tup: AudioBuffer | undefined;
let voice: { source: AudioBufferSourceNode; gain: GainNode } | undefined;
type PitchMode = "higher" | "lower" | "fixed";
let pitchMode: PitchMode = "higher";
let enabled = false;

// Match the logarithmic XR sizing ruler. Compress the extra range on fine layers
// so very small brushes still sound like spray.
export function brushRate(radius: number, mode: PitchMode): number {
  if (mode === "fixed" || !Number.isFinite(radius) || radius <= 0) return 1;
  const octaves = Math.log2(radius / 0.22);
  const semitones = Math.max(
    -10,
    Math.min(6, octaves < -1 ? -4 + 1.5 * (octaves + 1) : 4 * octaves),
  );
  return 2 ** ((mode === "lower" ? -semitones : semitones) / 12);
}

export function quietClay() {
  if (!voice || !context) return;
  const t = context.currentTime;
  voice.gain.gain.setTargetAtTime(0, t, 0.012);
  voice.source.stop(t + 0.09);
  voice = undefined;
}
export function spray(radius: number, pressure = 0.725) {
  if (!enabled || !context || !master || !foam || context.state !== "running") return;
  const t = context.currentTime;
  const rate = brushRate(radius, pitchMode);
  if (!voice) {
    const source = context.createBufferSource(),
      gain = context.createGain();
    source.buffer = foam;
    source.loop = true;
    source.playbackRate.value = rate;
    gain.gain.value = 0;
    source.connect(gain).connect(master);
    source.start();
    voice = { source, gain };
  }
  const p = Number.isFinite(pressure) ? Math.max(0, Math.min(1, (pressure - 0.45) / 0.55)) : 0;
  voice.source.playbackRate.setTargetAtTime(rate, t, 0.035);
  voice.gain.gain.setTargetAtTime(0.9 + 0.1 * p, t, 0.012);
}
// One short source per action. Resonance adds a hollow body or a harder contact.
const impacts = {
  stamp: { rate: 1, level: 1, resonance: 0 },
  layer: { rate: 0.96, level: 0.58, resonance: 0 },
  tube: { rate: 1.08, level: 0.7, resonance: 430 },
  connector: { rate: 1.24, level: 0.88, resonance: 1150 },
  duplicate: { rate: 1.42, level: 0.62, resonance: 0 },
  merge: { rate: 0.8, level: 1.08, resonance: 0 },
};
type Impact = keyof typeof impacts;
export function land(kind: Impact = "stamp") {
  if (!enabled || !context || !master || !tup || context.state !== "running") return;
  const source = context.createBufferSource();
  source.buffer = tup;
  const { rate, level, resonance } = impacts[kind];
  source.playbackRate.value = rate;
  const gain = context.createGain();
  gain.gain.value = level;
  gain.connect(master);
  if (resonance) {
    const body = context.createBiquadFilter();
    body.type = "peaking";
    body.frequency.value = resonance;
    body.Q.value = kind === "tube" ? 5 : 2;
    body.gain.value = kind === "tube" ? 10 : 12;
    source.connect(body).connect(gain);
  } else source.connect(gain);
  source.start();
}
// Store device preferences separately from project data. Unlock only on a user gesture.
export function installSound(xr: WebXRManager) {
  const toggle = document.querySelector<HTMLInputElement>("#sound-enabled")!;
  const volume = document.querySelector<HTMLInputElement>("#sound-volume")!;
  const level = document.querySelector<HTMLOutputElement>("#sound-level")!;
  const pitch = document.querySelector<HTMLSelectElement>("#sound-pitch")!;
  const hit = document.querySelector<HTMLButtonElement>("#sound-preview")!;
  const status = document.querySelector<HTMLElement>("#sound-status")!;
  const key = "sculpt.audio.v1";
  try {
    const prefs = JSON.parse(localStorage.getItem(key) ?? "null");
    toggle.checked = prefs?.enabled !== false;
    pitch.value =
      prefs?.pitchMode === "lower" || prefs?.pitchMode === "fixed"
        ? prefs.pitchMode
        : prefs?.linked === false
          ? "fixed"
          : "higher";
    if (Number.isFinite(prefs?.volume)) volume.valueAsNumber = prefs.volume;
  } catch {
    /* Settings still work without storage. */
  }
  function sync() {
    enabled = toggle.checked;
    pitchMode = pitch.value === "lower" || pitch.value === "fixed" ? pitch.value : "higher";
    level.value = volume.value + "%";
    hit.disabled = !enabled;
    if (!enabled) {
      quietClay();
      status.textContent = "";
    }
    master?.gain.setTargetAtTime(
      enabled ? volume.valueAsNumber / 100 : 0,
      master.context.currentTime,
      0.015,
    );
  }
  sync();
  let loading: Promise<void> | undefined;
  async function unlock() {
    if (!enabled) return;
    try {
      context ??= new AudioContext();
      const ctx = context;
      if (ctx.state !== "running") await ctx.resume();
      if (!master) {
        master = ctx.createGain();
        master.gain.value = enabled ? volume.valueAsNumber / 100 : 0;
        master.connect(ctx.destination);
      }
      if (!loading) {
        const get = async (name: string) => {
          const response = await fetch(import.meta.env.BASE_URL + "clay-audio/" + name + ".wav");
          if (!response.ok) throw Error("Missing audio");
          return ctx.decodeAudioData(await response.arrayBuffer());
        };
        loading = Promise.all([get("foam"), get("tup")]).then((buffers) => {
          [foam, tup] = buffers;
        });
      }
      await loading;
      status.textContent = "";
    } catch {
      loading = undefined;
      if (enabled) status.textContent = "Sound unavailable. Tap Play sound to retry.";
    }
  }
  function change() {
    sync();
    try {
      localStorage.setItem(
        key,
        JSON.stringify({ enabled, pitchMode, volume: volume.valueAsNumber }),
      );
    } catch {
      /* Session only. */
    }
  }
  toggle.onchange = () => {
    change();
    void unlock();
  };
  volume.oninput = change;
  pitch.onchange = change;
  hit.onclick = async () => {
    await unlock();
    const choice = document.querySelector<HTMLSelectElement>("#sound-choice")!.value;
    if (Object.hasOwn(impacts, choice)) land(choice as Impact);
  };
  const resume = () => {
    if (enabled && (!foam || context?.state !== "running")) void unlock();
  };
  window.addEventListener("pointerdown", resume, true);
  window.addEventListener("keydown", resume, true);
  window.addEventListener("click", resume, true);
  bindXRSound(xr, resume);
  window.addEventListener("blur", quietClay);
  window.addEventListener("pagehide", quietClay);
  document.addEventListener("visibilitychange", quietClay);
}

// Immersive controller actions don't pass through the desktop click handlers.
export function bindXRSound(xr: WebXRManager, resume: () => void) {
  let listeners: AbortController | undefined;
  xr.addEventListener("sessionstart", () => {
    const session = xr.getSession();
    if (!session) return;
    listeners?.abort();
    listeners = new AbortController();
    const options = { signal: listeners.signal };
    const resumeVisible = () => {
      if (session.visibilityState === "visible") resume();
    };
    session.addEventListener("visibilitychange", resumeVisible, options);
    session.addEventListener("selectstart", resumeVisible, options);
    session.addEventListener("squeezestart", resumeVisible, options);
    resumeVisible();
  });
  xr.addEventListener("sessionend", () => listeners?.abort());
}
