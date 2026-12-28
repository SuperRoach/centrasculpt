// Two views of the same example project. Project the lid and the case together
// so widening moves the fasteners but leaves the wall, vents and port unchanged.
export function caseDrawing(widthMM) {
  const width = widthMM * 3;
  const depth = 150;
  const x = (width + depth) * 0.46;
  const y = (width - depth) * 0.195;
  const centre = (width - depth) * 0.46;
  const front = (width + depth) * 0.195;
  const transform = `matrix(.92 .39 -.92 .39 ${-centre} ${-front})`;
  function shell(height, fill, top) {
    // The four rounded corners of the projected rectangle have an 18 unit radius.
    const edge = x - 9.7;
    return `<path fill="${fill}" d="M${-edge} ${-y}V${height - y}q0 5 10 9l${centre + edge - 26} ${front + y - 16}q16 7 32 0l${edge - centre - 26} ${y - front + 16}q10 -4 10 -9V${y}Z"/>
      <rect width="${width}" height="${depth}" rx="18" transform="${transform}" fill="${top}" stroke="#fff" stroke-opacity=".55" stroke-width="2"/>`;
  }
  const screws = [23, width - 23]
    .flatMap((a) =>
      [23, depth - 23].map(
        (b) =>
          `<circle cx="${a}" cy="${b}" r="9" fill="#ffe0ab"/><circle cx="${a}" cy="${b}" r="6" fill="#9a401e"/>`,
      ),
    )
    .join("");
  const vents = [0, 1, 2, 3, 4]
    .map(
      (n) =>
        `<rect x="${width / 2 - 40 + n * 18}" y="44" width="9" height="62" rx="4.5" fill="#843417" stroke="#ffca8b" stroke-width="2"/>`,
    )
    .join("");
  return `<g class="case-${widthMM}" transform="translate(280 203)">
    <g transform="translate(0 73)" opacity=".23" filter="url(#blur)"><rect width="${width}" height="${depth}" transform="${transform}" fill="#254b43"/></g>
    ${shell(66, "url(#forest)", "#bce0b0")}
    <g transform="${transform}"><rect x="10" y="10" width="${width - 20}" height="${depth - 20}" rx="11" fill="url(#well)"/></g>
    <g transform="matrix(.92 .39 0 1 ${-x} ${-y})">
      <rect x="40" y="22" width="54" height="20" rx="8" fill="#153532" stroke="#79a38a" stroke-width="2"/>
      <rect x="50" y="30" width="34" height="4" rx="2" fill="#abcba6"/>
      <circle cx="${width - 54}" cy="31" r="7" fill="#254b43"/><circle cx="${width - 54}" cy="31" r="4" fill="#ffb07b"/>
    </g>
    <path d="M${31 - x} ${-y}v-86M${x - 31} ${y}v-86M${centre} ${front - 13}v-86" stroke="#254b43" stroke-dasharray="4 5" stroke-width="1.8"/>
    <g transform="translate(0 -99)">
      ${shell(19, "url(#clay)", "url(#lid)")}
      <g transform="${transform}">${vents}${screws}</g>
    </g>
    <g transform="translate(${-x - 17} ${-y + 103}) rotate(22.97)">
      <path d="M0 -27v33M${width} -27v33M0 0h${width}" stroke="currentColor" stroke-width="1.6"/>
      <path d="M0 0l12 -4v8ZM${width} 0l-12 -4v8Z" fill="currentColor"/>
      <rect x="${width / 2 - 55}" y="-19" width="110" height="38" rx="19" fill="#254b43"/>
      <text x="${width / 2}" y="7" text-anchor="middle" font-size="22" font-weight="700" fill="#fbfcf8">${widthMM} mm</text>
    </g>
  </g>`;
}
