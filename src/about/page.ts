import { bindMark } from "../pliant-mark";
import outfits from "./outfits.svg?raw";

function element<T extends Element>(selector: string) {
  const match = document.querySelector<T>(selector);
  if (!match) throw new Error(`Missing About page element: ${selector}`);
  return match;
}

bindMark(element<SVGSVGElement>("header .pliant-mark"));

const links = element<HTMLElement>("nav");
const narrow = matchMedia("(max-width: 780px)");
function layout() {
  links.popover = narrow.matches ? "auto" : null;
}
layout();
narrow.addEventListener("change", layout);
links.addEventListener("click", () => {
  if (links.matches(":popover-open")) links.hidePopover();
});

const photo = element<HTMLButtonElement>(".photo");
const preview = element<HTMLDialogElement>("#preview");
preview.append(element(".photo img").cloneNode());
photo.disabled = false;
photo.onclick = () => preview.showModal();
preview.onclick = (event) => {
  if (event.target === preview) preview.close();
};

const pip = element<HTMLButtonElement>("#pip");
const status = element<HTMLElement>("#outfit");
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
pip.insertAdjacentHTML("beforeend", outfits);
const looks = [...pip.querySelectorAll<SVGGElement>("[data-description]")];
let current = -1;

function changeOutfit(index: number) {
  current = index;
  looks.forEach((look, i) => {
    look.style.display = i === current ? "" : "none";
  });
  status.textContent = looks[current]?.dataset.description ?? "Pip is back to his usual self.";
}

// A ring of paper confetti, with a little gravity as each piece loses speed.
function celebrate() {
  const colours = ["#ff9e4b", "#9d93d8", "#468665", "#ffd050"];
  const size = pip.offsetWidth;
  for (let i = 0; i < 18; i++) {
    const angle = Math.PI * (1 + (i + Math.random()) / 18);
    const speed = size * (0.48 + Math.random() * 0.32);
    const piece = document.createElement("span");
    piece.className = "confetti";
    piece.style.background = colours[i % colours.length];
    pip.append(piece);
    const frames = Array.from({ length: 13 }, (_, step) => {
      const t = step / 12;
      const x = speed * (t + 0.35) * Math.cos(angle);
      const y = speed * (t + 0.35) * Math.sin(angle) + size * 0.45 * t * t;
      return {
        transform: `translate(${x}px,${y}px) rotate(${i * 20 + 360 * t}deg)`,
        opacity: Math.min(1, (1 - t) * 3),
      };
    });
    const flight = piece.animate(frames, { duration: 520 + Math.random() * 300 });
    flight.onfinish = () => piece.remove();
  }
}

changeOutfit(-1);
pip.disabled = false;
pip.onclick = () => {
  changeOutfit(current + 1 === looks.length ? -1 : current + 1);
  if (!reducedMotion.matches) celebrate();
};
pip.onkeydown = (event) => {
  if (event.key === "Escape") changeOutfit(-1);
};
