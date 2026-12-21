// Shared by the editor, the static field guide and the icon renderer. The SVG
// has no fragment IDs, so multiple instances can live in the same document.
const home = { x: 76, y: 24 };
const clamp = (lo, value, hi) => Math.max(lo, Math.min(value, hi));
const round = (value) => +value.toFixed(2);

// Work along the line between the centres. Tangents join the 30 and 20 unit
// circles, with a narrower waist as the clay stretches. Below 40 units the
// smaller lobe sinks into the fixed one instead of folding the curves over.
function shape(x, y) {
  const dx = x - 34;
  const dy = y - 66;
  const distance = Math.hypot(dx, dy);
  const end = round(clamp(40, distance, 69) - 10);
  const reach = (end - 14) * 0.46;
  const near = (side) => `${round(14 + reach)} ${side * round(26.53 - reach * 0.528)}`;
  const far = (side) => `${round(end - reach)} ${side * round(17.32 - reach * 0.577)}`;
  const top = `M14 -26.53 C${near(-1)} ${far(-1)} ${end} -17.32`;
  const tip = `A20 20 0 1 1 ${end} 17.32 C${far(1)} ${near(1)} 14 26.53`;
  return {
    transform: `rotate(${round((Math.atan2(dy, dx) * 180) / Math.PI)}) scale(${round(clamp(0.42, distance / 40, 1))})`,
    body: `${top} ${tip} L0 0Z`,
    clay: `M${end} -17.32 ${tip} C${near(1)} ${far(-1)} ${end} -17.32Z`,
  };
}

const rest = shape(home.x, home.y);
export const markSvg = `<svg xmlns="http://www.w3.org/2000/svg" class="pliant-mark" viewBox="0 0 100 100" width="36" height="36" fill="var(--pliant-ink, #254b43)" aria-hidden="true">
  <g transform="translate(34 66)">
    <circle r="30"/>
    <g class="pliant-merge"><g transform="${rest.transform}">
      <path d="${rest.body}"/>
      <path fill="#f58a50" d="${rest.clay}"/>
    </g></g>
    <path d="M-15 7 A16.55 16.55 0 0 1 -5 -15.8" fill="none" stroke="var(--pliant-glint, #fbfcf8)" stroke-width="6.5" stroke-linecap="round"/>
  </g>
</svg>`;

/** Follow nearby, unpressed pointers without moving the hit target or
 * intercepting tool input. Run the spring only until the clay has settled. */
export function bindMark(svg) {
  const lobe = svg.querySelector(".pliant-merge > g");
  const brand = svg.closest(".brand");
  const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const position = { ...home };
  const velocity = { x: 0, y: 0 };
  let target = home;
  let frame = 0;
  let lastTime = 0;
  let bounds;

  function draw() {
    const pose = shape(clamp(20, position.x, 80), clamp(20, position.y, 80));
    lobe.setAttribute("transform", pose.transform);
    lobe.firstElementChild.setAttribute("d", pose.body);
    lobe.lastElementChild.setAttribute("d", pose.clay);
  }

  function step(time) {
    const dt = clamp(0, (time - lastTime) / 1000, 1 / 30);
    lastTime = time;
    let moving = false;
    for (const axis of ["x", "y"]) {
      const delta = target[axis] - position[axis];
      const damping = target === home ? 14 : 22;
      velocity[axis] += (delta * 340 - damping * velocity[axis]) * dt;
      position[axis] += velocity[axis] * dt;
      if (Math.abs(delta) > 0.04 || Math.abs(velocity[axis]) > 0.5) moving = true;
      else {
        position[axis] = target[axis];
        velocity[axis] = 0;
      }
    }
    draw();
    frame = moving ? requestAnimationFrame(step) : 0;
  }

  function aim(point) {
    if (target === point) return;
    target = point;
    if (!frame) {
      lastTime = performance.now();
      frame = requestAnimationFrame(step);
    }
  }

  const release = () => aim(home);
  function invalidate() {
    bounds = undefined;
    release();
  }
  function follow(event) {
    if (motion.matches || event.pointerType === "touch" || event.buttons) return release();
    bounds ??= svg.getBoundingClientRect();
    if (!bounds.width) return;
    const x = ((event.clientX - bounds.left) * 100) / bounds.width;
    const y = ((event.clientY - bounds.top) * 100) / bounds.height;
    const radius = 50 + Math.min(115, 5000 / bounds.width);
    if (Math.hypot(x - 50, y - 50) > radius || brand?.dataset.busy === "true") return release();
    aim({ x: clamp(21, x, 79), y: clamp(21, y, 79) });
  }
  const observer = new ResizeObserver(invalidate);
  observer.observe(svg);
  window.addEventListener("resize", invalidate);
  window.addEventListener("scroll", invalidate, true);
  window.addEventListener("pointermove", follow, { passive: true });
  window.addEventListener("pointercancel", release);
  window.addEventListener("blur", release);
  document.documentElement.addEventListener("pointerleave", release);
  function reset() {
    cancelAnimationFrame(frame);
    frame = 0;
    target = home;
    Object.assign(position, home);
    velocity.x = velocity.y = 0;
    draw();
  }
  motion.addEventListener("change", reset);
  if (brand) new MutationObserver(reset).observe(brand, { attributes: true, attributeFilter: ["data-busy"] });
}
