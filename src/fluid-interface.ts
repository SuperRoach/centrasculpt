const motion = globalThis.matchMedia?.("(prefers-reduced-motion: no-preference)");
const animations = new WeakMap<HTMLElement, Animation>();

/** Measure only on content changes. A second selection starts at the visible width,
 * even if the previous animation hasn't settled. Leave sizing to CSS afterwards. */
export function resizeFluidLabel(surface: HTMLElement, update: () => void) {
  const start = motion?.matches && surface.textContent ? surface.getBoundingClientRect().width : 0;
  animations.get(surface)?.cancel();
  update();
  if (!start) return 0;
  const end = surface.getBoundingClientRect().width;
  if (!end || Math.abs(end - start) < 0.5) return 0;

  const animation = surface.animate([{ width: `${start}px` }, { width: `${end}px` }], {
    duration: 240,
    easing: "cubic-bezier(.2,.8,.25,1)",
  });
  animations.set(surface, animation);
  return end - start;
}

export function setFluidCaption(caption: HTMLElement, label: string) {
  if (caption.textContent === label) return;
  const text = caption.querySelector<HTMLElement>(".fluid-text")!;
  animations.get(text)?.cancel();
  const growth = resizeFluidLabel(caption, () => {
    text.textContent = label;
  });
  // Give the capsule a head start before revealing a much longer word.
  if (growth > 8) {
    const reveal = text.animate(
      { opacity: [0, 1] },
      { delay: 80, duration: 95, fill: "backwards" },
    );
    animations.set(text, reveal);
  }
}
