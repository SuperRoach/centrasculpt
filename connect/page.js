import { bindMark } from "../src/pliant-mark.js";

bindMark(document.querySelector(".brand .pliant-mark"));

const example = document.querySelector("#example");
const button = example.querySelector("button");
button.hidden = false;
button.addEventListener("click", () => {
  const wide = example.classList.toggle("wide");
  button.textContent = wide ? "Undo change" : "Approve change";
  example.querySelector("#measurement").textContent = wide
    ? "Approved · 100 mm wide"
    : "Undone · 80 mm wide";
});
