import { bindMark } from "./pliant-mark.js";

bindMark(document.querySelector(".brand .pliant-mark"));

const menu = document.querySelector("#menu");
menu.addEventListener("click", () => {
  const expanded = menu.getAttribute("aria-expanded") !== "true";
  menu.setAttribute("aria-expanded", String(expanded));
  document.querySelector("#sidebar").classList.toggle("open", expanded);
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && menu.getAttribute("aria-expanded") === "true") {
    menu.setAttribute("aria-expanded", "false");
    document.querySelector("#sidebar").classList.remove("open");
    menu.focus();
  }
});
const theme = document.querySelector("#theme");
theme.addEventListener("click", () => {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  document.documentElement.dataset.pfTheme = next;
  try {
    localStorage.setItem("centra-guide-theme", next);
  } catch {
    /* Theme still works for this page. */
  }
});
// Native buttons preserve mouse/touch/keyboard semantics; all content stays visible without JS.
const wheelButtons = [...document.querySelectorAll('[data-wheel], [data-shortcut]')];
const panels = document.querySelectorAll('[data-wheel-panel]');
function chooseWheel(button) {
  const selected = button.dataset.wheel ?? button.dataset.shortcut;
  for (const b of wheelButtons) b.setAttribute('aria-pressed', String(b === button));
  for (const panel of panels) panel.hidden = panel.dataset.wheelPanel !== selected;
}
for (const group of document.querySelectorAll('.wheel-guide [role="group"]')) {
  const buttons = [...group.querySelectorAll('button')];
  for (const [i, button] of buttons.entries()) {
    button.addEventListener('click', () => chooseWheel(button));
    button.addEventListener('keydown', e => {
      let next;
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (i + 1) % buttons.length;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (i + buttons.length - 1) % buttons.length;
      if (e.key === 'Home') next = 0;
      if (e.key === 'End') next = buttons.length - 1;
      if (next !== undefined) {
        e.preventDefault();
        buttons[next].focus();
        chooseWheel(buttons[next]);
      }
    });
  }
}
if (wheelButtons.length) {
  chooseWheel(wheelButtons[0]);
  document.querySelector('.wheel-guide').classList.add('interactive');
}

// The plain link still opens the source PNG when scripting is unavailable.
const zoom = document.createElement("dialog");
zoom.className = "image-dialog";
zoom.setAttribute("aria-label", "Enlarged application screenshot");
zoom.innerHTML = `<div class="zoom-tools">
  <button type="button" aria-controls="zoom-stage">Actual pixels</button>
  <button type="button">Close image · Esc</button>
</div>
<div class="zoom-stage" id="zoom-stage" tabindex="0" role="region" aria-label="Screenshot"></div>
<p></p>`;
const [sizeButton, closeButton] = zoom.querySelectorAll("button");
const stage = zoom.querySelector(".zoom-stage");
const fullImage = document.createElement("img");
stage.append(fullImage);
document.body.append(zoom);
let opener;
function showOriginal(original) {
  stage.classList.toggle("original", original);
  sizeButton.textContent = original ? "Fit image" : "Actual pixels";
  stage.scrollTo(0, 0);
}
for (const link of document.querySelectorAll("[data-zoom]")) {
  link.addEventListener("click", event => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    opener = link;
    fullImage.src = link.href;
    fullImage.alt = link.querySelector("img").alt;
    zoom.querySelector("p").textContent = link.closest("figure").querySelector("figcaption").textContent;
    showOriginal(false);
    zoom.showModal();
    closeButton.focus();
  });
}
sizeButton.addEventListener("click", () => showOriginal(!stage.classList.contains("original")));
closeButton.addEventListener("click", () => zoom.close());
zoom.addEventListener("click", event => { if (event.target === zoom) zoom.close(); });
zoom.addEventListener("close", () => opener?.focus());
