// The same clay model appears in each environment. These are illustrations,
// separate from the editor screenshots recorded in the capture manifest.
const room = `
  <path fill="#ecdcc4" d="M0 0h400v240H0z"/>
  <path fill="#f9efde" d="M0 0h111v170L0 215z"/>
  <path fill="#bcd9d6" stroke="#fffaf0" stroke-width="9" d="M258 -12h124v137H258z"/>
  <path fill="#91b8a2" d="M263 101q40-50 78-20l36-22v61H263z"/>
  <path stroke="#fffaf0" stroke-width="6" d="M320 0v121m-60-73h119"/>
  <path fill="#c68f67" d="M0 164h400v76H0z"/>
  <path fill="#e4b88d" d="M0 166h400v62H0z"/>
  <path fill="#48735b" d="M62 144Q5 136 15 86q38 2 47 58Q42 49 78 37q23 31-16 107 20-69 55-55-7 48-55 55"/>
  <path fill="#b86644" d="M33 132h60l-9 47H42z"/>`;

const studio = `
  <path fill="#183d3c" d="M0 0h400v240H0z"/>
  <path stroke="#37605b" fill="none" d="M0 143h400M0 162h400M0 190h400M0 230h400M200 143v97m-48-97-55 97m151-97 55 97M105 143 0 225m295-82 105 82"/>
  <ellipse cx="200" cy="130" rx="139" ry="76" transform="rotate(-24 200 130)" fill="none" stroke="#70938a" stroke-dasharray="5 7"/>`;

function model(id) {
  return `<defs><radialGradient id="${id}-clay" cx=".33" cy=".22" r=".82">
    <stop stop-color="#eef5ac"/><stop offset=".64" stop-color="#b5ce78"/><stop offset="1" stop-color="#779354"/>
  </radialGradient></defs>
  <ellipse cx="200" cy="190" rx="65" ry="10" fill="#142c27" opacity=".22"/>
  <g fill="url(#${id}-clay)">
    <ellipse cx="172" cy="78" rx="21" ry="54" transform="rotate(-16 172 78)"/>
    <ellipse cx="228" cy="78" rx="21" ry="54" transform="rotate(16 228 78)"/>
    <path d="M134 132c0-39 26-65 66-65s66 26 66 65c0 33-29 52-66 52s-66-19-66-52"/>
  </g>
  <g fill="#304832"><circle cx="174" cy="121" r="6"/><circle cx="226" cy="121" r="6"/></g>
  <path d="M189 137q11 14 22 0" fill="none" stroke="#48623d" stroke-width="5" stroke-linecap="round"/>`;
}

const controller = `<g transform="translate(310 182) rotate(-35)">
  <rect x="-15" y="0" width="30" height="91" rx="15" fill="#d0d9d4"/>
  <ellipse rx="32" ry="27" fill="#f6f6ef"/>
  <ellipse cy="-5" rx="27" ry="22" fill="#233739"/>
  <circle cx="-9" cy="-10" r="9" fill="#687876"/>
  <circle cx="11" cy="-8" r="5" fill="#f18b50"/><circle cx="6" cy="5" r="5" fill="#99bda9"/>
</g>`;

const transfer = `
  <path fill="#dbe7da" d="M0 0h400v240H0z"/>
  <rect x="27" y="59" width="132" height="94" rx="9" fill="#244740"/>
  <path fill="#244740" d="M84 150h18v17h25v6H59v-6h25z"/>
  <g transform="translate(33 67) scale(.3)">${studio}${model("copy")}</g>
  <path d="M175 111h49l-10-10m10 10-10 10m-39 10h49m-49 0 10-10m-10 10 10 10" stroke="#386c60" stroke-width="4" fill="none" stroke-linecap="round"/>
  <rect x="256" y="67" width="104" height="85" rx="41" fill="none" stroke="#91aaa3" stroke-width="16"/>
  <rect x="240" y="101" width="136" height="74" rx="30" fill="#a9bdb7"/>
  <rect x="240" y="95" width="136" height="72" rx="30" fill="#fffef5"/>
  <path stroke="#304844" stroke-width="10" stroke-linecap="round" d="M273 120v20m35-20v20m35-20v20"/>`;

function illustration(kind) {
  const scene = kind === "handoff" ? transfer : kind === "phone"
    ? `<path fill="#c4dbd6" d="M0 0h400v240H0z"/>
       <rect x="32" y="18" width="336" height="204" rx="28" fill="#183734"/>
       <clipPath id="phone-screen"><rect x="41" y="27" width="318" height="186" rx="20"/></clipPath>
       <g clip-path="url(#phone-screen)"><g transform="translate(40 26) scale(.8)">${room}${model(kind)}</g></g>
       <circle cx="53" cy="120" r="5" fill="#183734"/>
       <g fill="#fcfaf0" stroke="#36564c" stroke-width="2"><circle cx="321" cy="78" r="16"/><circle cx="321" cy="120" r="16"/><circle cx="321" cy="162" r="16"/></g>
       <path d="M313 78h16m-8-8v16m-8 34h16m-16 42h16m-5-5 5 5-5 5m-6-10-5 5 5 5" stroke="#36564c" stroke-width="3" fill="none"/>`
    : (kind === "studio" ? studio : room) + model(kind) + controller +
      (kind === "studio" ? `<g transform="translate(400 0) scale(-1 1)">${controller}</g>` : "");
  return `<svg aria-hidden="true" viewBox="0 0 400 240">${scene}</svg>`;
}

export function highlightCards(shots) {
  const cards = [
    ["workspace", "brushes.html", "Sculpt in your browser", 'Build up clay, carve grooves and use a <a href="paint.html">mask</a> to protect fine details.'],
    ["studio", "quest.html#section-2", "VR Studio", "Turn the model with one controller and sculpt with the other."],
    ["headset", "quest.html#headset-passthrough", "Headset passthrough", "Keep your desk and surroundings in view while you sculpt with controllers."],
    ["phone", "quest.html#mobile-passthrough", "Mobile passthrough", "Inspect a model through a compatible phone’s camera. Add, subtract or move clay by touch."],
    ["enclosure-result", "enclosure-tutorial.html", "Design an electronics case", "Fit a lid, place mounting posts and leave room for connectors."],
    ["wide-slot", "inspection.html#walls", "Prepare for 3D printing", 'Check walls and gaps, then <a href="export.html">export the parts as STL files</a>.'],
    ["handoff", "quest.html#section-1", "Quest handoff", "Pair your computer and headset to send an editable copy with layers and references."],
    ["install-offline", "install.html#offline", "Work offline", "Once you see Ready offline, keep sculpting, saving and reading Help without a connection."],
  ];
  return '<div class="cards highlights">' + cards.map(([image, href, title, description]) => {
    const shot = shots.get(image);
    const media = shot
      ? `<img src="screenshots/${image}.png" width="${shot.width}" height="${shot.height}" loading="lazy" alt="">`
      : illustration(image);
    return `<div><a href="${href}">${media}<b>${title}</b></a><span>${description}</span></div>`;
  }).join("") + "</div>";
}
